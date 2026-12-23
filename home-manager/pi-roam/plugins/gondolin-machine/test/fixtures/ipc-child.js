import { findSession, connectToSession } from '@earendil-works/gondolin';
import { randomBytes } from 'node:crypto';

const session = await findSession(process.argv[2]);
if (!session?.alive) throw new Error('session not available');
const token = randomBytes(32).toString('hex');
let ipc, buffer = Buffer.alloc(0), synced = false, phase = 0, commandOutput = '';
const timeout = setTimeout(() => { console.error('timed out'); process.exit(1); }, 20000);
function request(id, value) {
  const json = Buffer.from(JSON.stringify(value)); const frame = Buffer.alloc(13 + json.length);
  frame.writeUInt32BE(frame.length - 4); frame[4] = 1; frame.writeUInt32BE(id, 5); frame.writeUInt32BE(json.length, 9); json.copy(frame, 13);
  ipc.send({ type: 'stdin', id: 1, data: frame.toString('base64') });
}
ipc = connectToSession(session.socketPath, {
  onConnect() { ipc.send({ type: 'exec', id: 1, cmd: '/tmp/pi-env', argv: ['serve', '--token', token], stdin: true }); },
  onJson(m) {
    if (m.type === 'error') { console.error('IPC error', JSON.stringify(m)); process.exit(1); }
    if (m.type === 'exec_response' && phase !== 3) { console.error('pi-env ended early', JSON.stringify(m)); process.exit(1); }
  },
  onBinary(frame) {
    const tag = frame[0], id = frame.readUInt32BE(1), bytes = frame.subarray(5);
    if (id !== 1) return;
    if (tag === 2) { console.error('guest stderr:', bytes.toString()); return; }
    if (tag !== 1) return;
    buffer = Buffer.concat([buffer, bytes]);
    if (!synced) {
      const n = buffer.indexOf(10); if (n < 0) return;
      if (buffer.subarray(0,n).toString() !== `PI-ENV ${token}`) throw new Error('unexpected sync');
      buffer = buffer.subarray(n + 1); synced = true; request(1, { op: 'hello', protocol: 1 });
    }
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
      const n = buffer.readUInt32BE(0); const f = buffer.subarray(0, n+4); buffer = buffer.subarray(n+4);
      const type = f[4], rid = f.readUInt32BE(5), jlen = f.readUInt32BE(9);
      const json = JSON.parse(f.subarray(13,13+jlen).toString()); const payload = f.subarray(13+jlen);
      if (type === 3) throw new Error(JSON.stringify(json));
      if (rid === 1 && type === 2 && phase === 0) {
        if (json.protocol !== 1) throw new Error('hello protocol mismatch');
        phase = 1; request(2, { op:'exec', argv:['cat','/tmp/shared-across-processes'], cwd:'/tmp', env:{}, inheritEnv:true });
      } else if (rid === 2 && type === 4 && json.kind === 'output') commandOutput += payload.toString();
      else if (rid === 2 && type === 2) {
        if (json.exitCode !== 0 || commandOutput !== 'written-by-owner') throw new Error('wrong command output');
        phase = 3; clearTimeout(timeout); ipc.send({type:'stdin',id:1,eof:true});
        console.log(JSON.stringify({protocol:1, output:commandOutput, pid:process.pid}));
        ipc.close();
      }
    }
  },
  onClose(error) { if (phase !== 3) { console.error('IPC closed',error); process.exitCode = 1; clearTimeout(timeout); } },
});
