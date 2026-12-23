import { connectToSession } from '@earendil-works/gondolin';

// One IPC client and guest pi-env process per Pi Roam Connection. The caller
// must already have authorized access to the session socket. This is a byte
// transport, not an authorization or VM-lifecycle mechanism.
export function gondolinTransport(socketPath, daemonPath, token, events, signal, connect = connectToSession) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Gondolin connection aborted')); return; }
    let ipc, opened = false, ended = false, closing = false, finished = false;
    let queue = [], pending = 0, queued = 0, eofSent = false, closeTimer;
    const ID = 1, CHUNK = 16 * 1024, WINDOW = 256 * 1024, MAX_QUEUE = 32 * 1024 * 1024;
    let resolveClose; const closed = new Promise(r => { resolveClose = r; });
    const finish = (reason) => {
      if (finished) return;
      finished = true; clearTimeout(closeTimer); signal?.removeEventListener('abort', onAbort);
      ipc?.close(); queue = []; resolveClose();
      if (!opened) reject(new Error(reason));
      else if (!ended && !closing) { ended = true; events.end(reason); }
    };
    const send = message => { if (!finished) ipc.send(message); };
    const pump = () => {
      if (finished) return;
      // Only one outstanding write: Gondolin's stdin_ack is the backpressure signal.
      if (!pending && queue.length) {
        const chunk = queue.shift(); queued -= chunk.length; pending = chunk.length;
        send({ type: 'stdin', id: ID, data: chunk.toString('base64') });
      }
      if (closing && !queue.length && !pending && !eofSent) {
        eofSent = true; send({ type: 'stdin', id: ID, eof: true });
      }
    };
    const onAbort = () => finish('Gondolin connection aborted');
    const transport = {
      write(data) {
        if (finished || closing) return;
        const bytes = Buffer.from(data);
        if (queued + pending + bytes.length > MAX_QUEUE) { finish('Gondolin stdin queue limit exceeded'); return; }
        for (let i = 0; i < bytes.length; i += CHUNK) { const b = bytes.subarray(i, i + CHUNK); queue.push(b); queued += b.length; }
        pump();
      },
      close() {
        if (finished || closing) return closed;
        closing = true;
        // Don't wait forever if the guest or IPC connection no longer responds.
        closeTimer = setTimeout(() => finish('Gondolin close timed out'), 2000);
        closeTimer.unref?.(); pump(); return closed;
      },
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      ipc = connect(socketPath, {
        onConnect() {
          if (finished) return;
          opened = true;
          send({ type: 'exec', id: ID, cmd: daemonPath, argv: ['serve', '--token', token], stdin: true, stdout_window: WINDOW, stderr_window: WINDOW });
          resolve(transport);
        },
        onJson(message) {
          if (finished) return;
          if (message.type === 'stdin_ack' && message.id === ID) {
            pending = Math.max(0, pending - message.bytes); pump();
          } else if (message.type === 'error' && (message.id === ID || message.id === undefined)) {
            finish(`Gondolin IPC error: ${message.message || message.code}`);
          } else if (message.type === 'exec_response' && message.id === ID) {
            finish(`Gondolin pi-env exited (code ${message.exit_code})`);
          }
        },
        onBinary(frame) {
          if (finished || frame.length < 5 || frame.readUInt32BE(1) !== ID) return;
          const kind = frame[0], data = frame.subarray(5);
          if (kind === 1) { events.data(data); send({ type: 'exec_window', id: ID, stdout: data.length }); }
          else if (kind === 2) { events.log(data.toString('utf8')); send({ type: 'exec_window', id: ID, stderr: data.length }); }
        },
        onClose(error) { finish(`Gondolin IPC closed${error ? `: ${error.message}` : ''}`); },
      });
    } catch (error) { finish(`Gondolin IPC failed: ${error.message}`); }
  });
}
