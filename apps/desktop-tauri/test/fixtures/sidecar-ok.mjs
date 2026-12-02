// smoke-sidecar 시험용 가짜 sidecar: ready 틀을 보내고 stdin 이 닫히면 끝난다
const body = Buffer.from(JSON.stringify({ t: 'ready', channels: ['a'] }));
const head = Buffer.alloc(5);
head.writeUInt8(1, 0);
head.writeUInt32BE(body.length, 1);
process.stdout.write(Buffer.concat([head, body]));
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
