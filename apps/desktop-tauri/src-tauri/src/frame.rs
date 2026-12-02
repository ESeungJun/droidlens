//! Rust 껍데기 ↔ Node sidecar 표준 입출력 틀 (#190, docs/설계서.md "sidecar 통신").
//!   [종류 1바이트][본문 길이 4바이트, big-endian][본문]
//!   종류 1 = JSON(UTF-8), 2 = 바이너리: 본문 = [메타 JSON 길이 4바이트][메타 JSON][바이트]
//! sidecar 쪽 구현은 sidecar/frame.ts. 두 쪽 형식이 같아야 한다.

use serde_json::Value;
use std::io::{self, Read};

pub const KIND_JSON: u8 = 1;
pub const KIND_BIN: u8 = 2;
/// 틀 하나의 본문 상한. sidecar/frame.ts 의 MAX_BODY 와 같다
pub const MAX_BODY: usize = 64 * 1024 * 1024;

#[derive(Debug, PartialEq)]
pub enum Frame {
    Json(Value),
    /// body 는 받은 본문 그대로([메타 길이][메타 JSON][바이트]), 바이트는 body[at..].
    /// 잘라 내지 않고 두는 까닭: 바이트 이벤트(미러 조각)는 이 본문을 복사 없이 화면 Channel 로 넘긴다
    Bin { meta: Value, body: Vec<u8>, at: usize },
}

pub fn encode_json(v: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(v).expect("JSON 값은 항상 직렬화된다");
    let mut out = Vec::with_capacity(5 + body.len());
    out.push(KIND_JSON);
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(&body);
    out
}

fn bad(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.to_string())
}

/// 틀 하나를 읽는다. 시작에서 입력이 끝나면 Ok(None), 형식이 틀리면 Err(부르는 쪽이 연결을 끊는다)
pub fn read_frame(r: &mut impl Read) -> io::Result<Option<Frame>> {
    let mut head = [0u8; 5];
    match r.read_exact(&mut head[..1]) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    r.read_exact(&mut head[1..])?;
    let kind = head[0];
    let len = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if kind != KIND_JSON && kind != KIND_BIN {
        return Err(bad("모르는 틀 종류"));
    }
    if len > MAX_BODY {
        return Err(bad("틀 본문이 너무 큼"));
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body)?;
    if kind == KIND_JSON {
        let v = serde_json::from_slice(&body).map_err(|_| bad("JSON 틀을 읽지 못함"))?;
        return Ok(Some(Frame::Json(v)));
    }
    if body.len() < 4 {
        return Err(bad("바이너리 틀이 짧음"));
    }
    let ml = u32::from_be_bytes([body[0], body[1], body[2], body[3]]) as usize;
    if 4 + ml > body.len() {
        return Err(bad("바이너리 틀의 메타 길이가 틀림"));
    }
    let meta = serde_json::from_slice(&body[4..4 + ml]).map_err(|_| bad("바이너리 틀의 메타를 읽지 못함"))?;
    Ok(Some(Frame::Bin { meta, body, at: 4 + ml }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    fn bin(meta: &Value, bytes: &[u8]) -> Vec<u8> {
        let m = serde_json::to_vec(meta).unwrap();
        let mut out = vec![KIND_BIN];
        out.extend_from_slice(&((4 + m.len() + bytes.len()) as u32).to_be_bytes());
        out.extend_from_slice(&(m.len() as u32).to_be_bytes());
        out.extend_from_slice(&m);
        out.extend_from_slice(bytes);
        out
    }

    #[test]
    fn json_틀을_주고받는다() {
        let v = json!({"t": "call", "id": 1, "ch": "devices", "args": ["한글\n줄바꿈"]});
        let mut c = Cursor::new(encode_json(&v));
        assert_eq!(read_frame(&mut c).unwrap(), Some(Frame::Json(v)));
        assert_eq!(read_frame(&mut c).unwrap(), None, "다 읽으면 None");
    }

    #[test]
    fn 바이너리_틀은_줄바꿈과_0바이트를_그대로_넘긴다() {
        let bytes = [0u8, 10, 13, 255, 0];
        let framed = bin(&json!({"t": "res", "id": 7}), &bytes);
        let mut c = Cursor::new(framed.clone());
        match read_frame(&mut c).unwrap() {
            Some(Frame::Bin { meta, body, at }) => {
                assert_eq!(meta, json!({"t": "res", "id": 7}));
                assert_eq!(&body[at..], bytes);
                assert_eq!(body, framed[5..], "본문은 잘라 내지 않고 받은 그대로 둔다(화면으로 복사 없이 넘기게)");
            }
            other => panic!("바이너리 틀이어야 함: {other:?}"),
        }
    }

    #[test]
    fn 여러_틀이_이어져도_하나씩_읽는다() {
        let mut buf = encode_json(&json!(1));
        buf.extend(bin(&json!({}), b"ab"));
        buf.extend(encode_json(&json!("끝")));
        let mut c = Cursor::new(buf);
        assert_eq!(read_frame(&mut c).unwrap(), Some(Frame::Json(json!(1))));
        assert!(matches!(read_frame(&mut c).unwrap(), Some(Frame::Bin { .. })));
        assert_eq!(read_frame(&mut c).unwrap(), Some(Frame::Json(json!("끝"))));
    }

    #[test]
    fn 형식이_틀린_틀은_거절한다() {
        // 모르는 종류
        assert!(read_frame(&mut Cursor::new(vec![9, 0, 0, 0, 0])).is_err());
        // 상한을 넘는 길이
        let mut big = vec![KIND_JSON];
        big.extend_from_slice(&((MAX_BODY + 1) as u32).to_be_bytes());
        assert!(read_frame(&mut Cursor::new(big)).is_err());
        // 본문이 덜 옴
        assert!(read_frame(&mut Cursor::new(vec![KIND_JSON, 0, 0, 0, 5, b'{'])).is_err());
        // 메타 길이가 본문보다 큼
        assert!(read_frame(&mut Cursor::new(vec![KIND_BIN, 0, 0, 0, 4, 0, 0, 0, 9])).is_err());
        // JSON 이 아님
        assert!(read_frame(&mut Cursor::new(vec![KIND_JSON, 0, 0, 0, 1, b'{'])).is_err());
    }
}
