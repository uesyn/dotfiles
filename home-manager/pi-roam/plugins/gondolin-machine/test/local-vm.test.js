import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { LocalVm } from '../src/local-vm.js';

const binary = process.env.PI_ENV_BINARY ?? '';

test('local VM supports multiple pi-env connections and cleanup', { skip: !existsSync(binary), timeout: 90000 }, async () => {
  const vm = new LocalVm({ piEnvPath: binary });
  try {
    const [a, b] = await Promise.all([vm.connect(), vm.connect()]);
    assert.notEqual(a.token, b.token);
    const one = new Client(a); const two = new Client(b);
    assert.equal((await one.request({ op: 'hello', protocol: 1 })).json.protocol, 1);
    assert.equal((await two.request({ op: 'hello', protocol: 1 })).json.protocol, 1);
    await one.request({ op: 'write', path: '/tmp/gondolin-shared-check', append: false }, Buffer.from('shared'));
    const result = await two.request({ op: 'exec', argv: ['cat', '/tmp/gondolin-shared-check'], cwd: '/tmp', env: {}, inheritEnv: true });
    assert.equal(result.json.exitCode, 0);
    assert.equal(result.output, 'shared');
    const pty = await two.request({ op: 'pty', argv: ['sh', '-c', 'test -t 0 && echo pty-ok'], cwd: '/tmp', env: {}, inheritEnv: true, cols: 80, rows: 24 });
    assert.equal(pty.json.exitCode, 0); assert.match(pty.output, /pty-ok/);
    a.process.end(); b.process.end(); await Promise.all([a.process.result, b.process.result]);
  } finally { await vm.close(); }
  await assert.rejects(() => vm.connect(), /closed/);
});

// Minimal protocol client for the experiment, deliberately not production code.
class Client {
  constructor({ token, process }) {
    this.process = process; this.buf = Buffer.alloc(0); this.sync = false; this.id = 0; this.wait = new Map();
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    process.stderr.on('data', () => {});
    process.result.then(() => this.fail(new Error('pi-env exited')), e => this.fail(e));
    process.stdout.on('data', data => {
      this.buf = Buffer.concat([this.buf, data]);
      if (!this.sync) {
        const n = this.buf.indexOf(10); if (n < 0) return;
        if (this.buf.subarray(0, n).toString() !== `PI-ENV ${token}`) { this.fail(new Error('bad sync')); return; }
        this.buf = this.buf.subarray(n + 1); this.sync = true; this.resolveReady();
      }
      while (this.buf.length >= 4 && this.buf.length >= 4 + this.buf.readUInt32BE(0)) {
        const len = this.buf.readUInt32BE(0); const f = this.buf.subarray(0, len + 4); this.buf = this.buf.subarray(len + 4);
        const type = f[4], id = f.readUInt32BE(5), jlen = f.readUInt32BE(9);
        const json = JSON.parse(f.subarray(13, 13 + jlen).toString()); const bytes = f.subarray(13 + jlen);
        const w = this.wait.get(id); if (!w) continue;
        if (type === 4) { if (json.kind === 'output') w.output += bytes.toString(); }
        else { this.wait.delete(id); if (type === 3) w.reject(new Error(JSON.stringify(json))); else w.resolve({ json, output: w.output }); }
      }
    });
  }
  fail(e) { this.rejectReady(e); for (const w of this.wait.values()) w.reject(e); this.wait.clear(); }
  async request(json, payload = Buffer.alloc(0)) {
    await this.ready; const id = ++this.id, j = Buffer.from(JSON.stringify(json)); const f = Buffer.alloc(13 + j.length + payload.length);
    f.writeUInt32BE(f.length - 4); f[4] = 1; f.writeUInt32BE(id, 5); f.writeUInt32BE(j.length, 9); j.copy(f, 13); payload.copy(f, 13 + j.length);
    return new Promise((resolve, reject) => { this.wait.set(id, { resolve, reject, output: '' }); this.process.write(f); });
  }
}

test('separate OS process uses Gondolin session IPC and pi-env', { skip: !existsSync(binary), timeout: 90000 }, async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const vm = new LocalVm({ piEnvPath: binary });
  try {
    const owner = await vm.start();
    const written = await owner.exec(['sh', '-c', 'printf written-by-owner > /tmp/shared-across-processes']);
    assert.equal(written.exitCode, 0);
    const child = await promisify(execFile)(process.execPath, [new URL('./fixtures/ipc-child.js', import.meta.url).pathname, owner.id], { timeout: 30000 });
    const result = JSON.parse(child.stdout);
    assert.notEqual(result.pid, process.pid);
    assert.equal(result.protocol, 1);
    assert.equal(result.output, 'written-by-owner');
  } finally { await vm.close(); }
});

test('configured host mounts can be read-only', { skip: !existsSync(binary), timeout: 90000 }, async () => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'gondolin-mount-test-'));
  const vm = new LocalVm({ piEnvPath: binary, mounts: [{host: dir, guest: '/workspace', readOnly: true}] });
  try {
    await writeFile(path.join(dir,'example'), 'host-value');
    const guest = await vm.start();
    const read = await guest.exec(['cat','/workspace/example']);
    assert.equal(read.exitCode, 0); assert.equal(read.stdout,'host-value');
    const write = await guest.exec(['sh','-c','printf changed > /workspace/example']);
    assert.notEqual(write.exitCode, 0);
    assert.equal(await readFile(path.join(dir,'example'),'utf8'), 'host-value');
  } finally { await vm.close(); await rm(dir, {recursive:true,force:true}); }
});

test('network policy denies HTTP in a real VM and keeps internal IPs blocked', { skip: !existsSync(binary), timeout: 90000 }, async () => {
  const vm = new LocalVm({ piEnvPath: binary, networkPolicy: { defaultAction: 'allow', rules: [{
    action: 'deny', condition: { type: 'group', operator: 'and', children: [
      { type: 'condition', field: 'host', operator: 'exact', value: 'example.com' },
      { type: 'condition', field: 'path', operator: 'prefix', value: '/private' },
    ] },
  }] } });
  try {
    const guest = await vm.start();
    for (const url of ['http://example.com/private', 'http://example.com./private', 'http://example.com/%70rivate', 'http://169.254.169.254/']) {
      const result = await guest.exec(['curl', '-sS', '--max-time', '10', '-o', '/dev/null', '-w', '%{http_code}', url]);
      assert.equal(result.exitCode, 0, result.stderr);
      assert.equal(result.stdout, '403', url);
    }
  } finally { await vm.close(); }
});
