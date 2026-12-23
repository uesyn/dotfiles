import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { findSession } from '@earendil-works/gondolin';
import { LocalVm } from '../src/local-vm.js';
import { gondolinTransport } from '../src/transport.js';

const binary = process.env.PI_ENV_BINARY ?? '';
const modulePath = process.env.PI_ENV_MODULE ?? createRequire(import.meta.url).resolve('@earendil-works/pi-env');

test('pi-env Connection works over Gondolin IPC, including binary transfers', { skip: !existsSync(binary) || !existsSync(modulePath), timeout: 90000 }, async () => {
  const { Connection } = await import(modulePath);
  const vm = new LocalVm({ piEnvPath: binary });
  let c;
  try {
    const owner = await vm.start(); const session = await findSession(owner.id);
    assert.ok(session?.alive);
    c = new Connection({ transport: (token, events, signal) => gondolinTransport(session.socketPath, '/tmp/pi-env', token, events, signal) });
    const info = await c.info(); assert.equal(info.protocol, 1); assert.equal(info.os, 'linux');
    const payload = randomBytes(1024 * 1024);
    await c.request('write', { path: '/tmp/transport-binary', append: false }, { payload });
    const { json } = await c.request('open', { path: '/tmp/transport-binary', mode: 'read' });
    const read = await c.request('pread', { handle: json.handle, length: payload.length });
    assert.deepEqual(Buffer.from(read.payload), payload);
    await c.request('close', { handle: json.handle });
  } finally { await c?.close(); await vm.close(); }
});

test('pre-aborted transport does not connect', async () => {
  const signal = AbortSignal.abort(); let called = false;
  await assert.rejects(gondolinTransport('x', '/x', 'x', {}, signal, () => { called = true; }), /aborted/);
  assert.equal(called, false);
});

test('adapter sends bounded chunks, waits for ack, and ends on exit', async () => {
  let callbacks; const sent = []; let ended = 0; let closed = false;
  const connector = (_path, cb) => { callbacks = cb; queueMicrotask(cb.onConnect); return { send: m => sent.push(m), close: () => { closed = true; } }; };
  const events = { data() {}, log() {}, end() { ended++; } };
  const t = await gondolinTransport('/socket', '/pi-env', 'abcd', events, undefined, connector);
  t.write(Buffer.alloc(40000, 1));
  assert.equal(sent.filter(m => m.type === 'stdin').length, 1);
  for (let i = 0; i < 3; i++) {
    const m = sent.filter(x => x.type === 'stdin' && x.data)[i];
    assert.ok(m); const len = Buffer.from(m.data, 'base64').length; assert.ok(len <= 16384);
    callbacks.onJson({ type:'stdin_ack', id:1, bytes:len });
  }
  const close = t.close(); assert.ok(sent.some(m => m.type === 'stdin' && m.eof));
  callbacks.onJson({ type:'exec_response', id:1, exit_code:0 }); await close;
  assert.equal(closed, true); assert.equal(ended, 0);
});

test('unexpected IPC failure notifies once', async () => {
  let cb, ended = 0;
  const t = await gondolinTransport('/socket','/pi-env','abcd', {data(){},log(){},end(){ended++;}}, undefined,
    (_path, callbacks) => { cb = callbacks; queueMicrotask(cb.onConnect); return {send(){},close(){}}; });
  cb.onClose(new Error('lost')); cb.onClose(); await t.close(); assert.equal(ended, 1);
});
