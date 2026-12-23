import { createReadStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { VM } from '@earendil-works/gondolin';
import { vmOptions } from './config.js';

// Experimental substrate, not a Pi Roam machine plugin. Only local VM creation
// is accepted: arbitrary native commands/connections would escape this boundary.
export class LocalVm {
  #vm; #started; #closing; #stopRequested = false; #closed = false; #processes = new Set();
  #createVm;
  constructor(config, { createVm = options => VM.create(options) } = {}) {
    this.#createVm = createVm;
    this.options = vmOptions(config);
    this.piEnvPath = config.piEnvPath;
  }
  async start() {
    if (this.#stopRequested) throw new Error('VM has been closed');
    if (!this.#started) this.#started = this.#start();
    return this.#started;
  }
  async #start() {
    const vm = await this.#createVm(this.options);
    this.#vm = vm;
    try {
      const result = await vm.exec(['sh', '-c', 'umask 077; cat > /tmp/pi-env && chmod 700 /tmp/pi-env'], {
        stdin: createReadStream(this.piEnvPath),
      });
      if (result.exitCode !== 0) throw new Error(`pi-env installation failed: ${result.stderr}`);
      return vm;
    } catch (error) {
      try { await vm.close(); this.#vm = undefined; }
      catch (closeError) { throw new AggregateError([error, closeError], 'VM startup and cleanup failed'); }
      throw error;
    }
  }
  async connect() {
    const vm = await this.start();
    if (this.#stopRequested) throw new Error('VM has been closed');
    const token = randomBytes(32).toString('hex');
    const process = vm.exec(['/tmp/pi-env', 'serve', '--token', token], { stdin: true, stdout: 'pipe', stderr: 'pipe' });
    this.#processes.add(process);
    process.result.finally(() => this.#processes.delete(process)).catch(() => {});
    return { token, process };
  }
  close() {
    this.#stopRequested = true;
    if (this.#closed) return Promise.resolve();
    if (this.#closing) return this.#closing;
    const closing = (async () => {
      try { await this.#started; } catch { /* A failed startup may still need cleanup. */ }
      for (const process of this.#processes) process.kill();
      if (this.#vm) await this.#vm.close();
      this.#vm = undefined;
      this.#closed = true;
    })();
    this.#closing = closing;
    closing.then(() => { this.#closing = undefined; }, () => { this.#closing = undefined; });
    return closing;
  }
}
