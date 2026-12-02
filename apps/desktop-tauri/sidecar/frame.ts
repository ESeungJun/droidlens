/**
 * Rust 껍데기 ↔ Node sidecar 사이 표준 입출력 틀(frame) (#190, docs/설계서.md "sidecar 통신").
 *   [종류 1바이트][본문 길이 4바이트, big-endian][본문]
 *   종류 1 = JSON(UTF-8), 2 = 바이너리: 본문 = [메타 JSON 길이 4바이트][메타 JSON][바이트]
 * 줄바꿈으로 자르지 않으므로 바이너리를 그대로 보낸다(시험판의 "JSON 한 줄"은 Uint8Array 가 깨졌다).
 */
export const KIND_JSON = 1;
export const KIND_BIN = 2;
/** 틀 하나의 본문 상한. 넘으면 끊는다(잘못된 길이로 메모리를 다 쓰지 않게) */
export const MAX_BODY = 64 * 1024 * 1024;

export type Frame = { kind: typeof KIND_JSON; json: unknown } | { kind: typeof KIND_BIN; meta: unknown; bytes: Uint8Array };

function head(kind: number, len: number): Buffer {
  if (len > MAX_BODY) throw new Error(`틀 본문이 너무 큼: ${len}`);
  const h = Buffer.alloc(5);
  h.writeUInt8(kind, 0);
  h.writeUInt32BE(len, 1);
  return h;
}

export function encodeJson(v: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(v), 'utf8');
  return Buffer.concat([head(KIND_JSON, body.length), body]);
}

export function encodeBin(meta: unknown, bytes: Uint8Array): Buffer {
  const m = Buffer.from(JSON.stringify(meta), 'utf8');
  const ml = Buffer.alloc(4);
  ml.writeUInt32BE(m.length, 0);
  return Buffer.concat([head(KIND_BIN, 4 + m.length + bytes.byteLength), ml, m, bytes]);
}

/** 조각난 입력을 모아 틀 단위로 돌려준다. 형식이 틀리면 throw(부르는 쪽이 연결을 끊는다) */
export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array): Frame[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out: Frame[] = [];
    while (this.buf.length >= 5) {
      const kind = this.buf.readUInt8(0);
      const len = this.buf.readUInt32BE(1);
      if (kind !== KIND_JSON && kind !== KIND_BIN) throw new Error(`모르는 틀 종류: ${kind}`);
      if (len > MAX_BODY) throw new Error(`틀 본문이 너무 큼: ${len}`);
      if (this.buf.length < 5 + len) break;
      const body = this.buf.subarray(5, 5 + len);
      this.buf = this.buf.subarray(5 + len);
      if (kind === KIND_JSON) {
        out.push({ kind, json: JSON.parse(body.toString('utf8')) });
      } else {
        if (body.length < 4) throw new Error('바이너리 틀이 짧음');
        const ml = body.readUInt32BE(0);
        if (4 + ml > body.length) throw new Error('바이너리 틀의 메타 길이가 틀림');
        out.push({ kind, meta: JSON.parse(body.subarray(4, 4 + ml).toString('utf8')), bytes: new Uint8Array(body.subarray(4 + ml)) });
      }
    }
    return out;
  }
}
