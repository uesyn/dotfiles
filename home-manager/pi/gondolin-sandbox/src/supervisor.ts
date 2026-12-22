import { appendFileSync, chmodSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createServer, type Server, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { VM, type VMOptions } from "@earendil-works/gondolin";
import { ConfigError, loadConfigFile, type SandboxConfig } from "./config.ts";
import { isCwdCovered, resolveMountsForStart, type ResolvedMount } from "./mounts.ts";
import {
  RpcRemoteError,
  attachRpcReader,
  writeRpcMessage,
  type FsStat,
  type RpcDataEvent,
  type RpcFailure,
  type RpcSuccess,
  type SupervisorStatus,
  type SupervisorVmStatus,
} from "./rpc.ts";
import { buildVmOptions } from "./vm-options.ts";

type ExecResultLike = {
  exitCode: number | null;
  signal?: number;
  stdout?: string;
};

type ExecProcessLike = PromiseLike<ExecResultLike> & {
  output(): AsyncIterable<{ stream?: "stdout" | "stderr"; data: Buffer }>;
};

type SshAccessLike = {
  host: string;
  port: number;
  user: string;
  command: string;
  close(): Promise<void>;
};

type IngressAccessLike = {
  url: string;
  close(): Promise<void>;
};

export type VmLike = {
  id: string;
  fs: {
    access(path: string, options?: { mode?: number }): Promise<void>;
    mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
    listDir(path: string): Promise<string[]>;
    stat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean; size: number }>;
    readFile(path: string, options?: unknown): Promise<Buffer | string>;
    writeFile(path: string, data: string, options?: { encoding?: BufferEncoding }): Promise<void>;
  };
  exec(command: string | string[], options?: Record<string, unknown>): ExecProcessLike;
  start?(): Promise<void>;
  close(): Promise<void>;
  enableSsh?(options?: { user?: string; listenHost?: string; listenPort?: number }): Promise<SshAccessLike>;
  enableIngress?(options?: { listenHost?: string; listenPort?: number; allowWebSockets?: boolean }): Promise<IngressAccessLike>;
  setIngressRoutes?(routes: Array<{ prefix: string; port: number; stripPrefix: boolean }>): void;
};

export type VmFactory = (options: VMOptions) => Promise<VmLike>;

export type SandboxSupervisorOptions = {
  configPath: string;
  socketPath: string;
  hostEnv?: NodeJS.ProcessEnv;
  homeDir?: string;
  createVm?: VmFactory;
};

type ClientConnection = {
  socket: Socket;
  execs: Map<number, AbortController>;
};

type RequestOutcome = {
  result?: unknown;
  shutdown?: boolean;
};

function asRecord(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RpcRemoteError("INVALID_PARAMS", `${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new RpcRemoteError("INVALID_PARAMS", `${key} must be a string`);
  return value;
}

function optionalBoolean(record: Record<string, unknown>, key: string, fallback = false): boolean {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new RpcRemoteError("INVALID_PARAMS", `${key} must be a boolean`);
  return value;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RpcRemoteError("INVALID_PARAMS", `${key} must be a number`);
  return value;
}

function errorPayload(error: unknown): { code: string; message: string } {
  if (error instanceof RpcRemoteError) return { code: error.code, message: error.message };
  if (error instanceof ConfigError) return { code: error.code, message: error.message };
  if (error instanceof Error) {
    const code = typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "ERROR";
    return { code, message: error.message };
  }
  return { code: "ERROR", message: String(error) };
}

export class SandboxSupervisor {
  readonly configPath: string;
  readonly socketPath: string;
  readonly logPath: string;
  readonly lockPath: string;
  readonly hostEnv: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly config: SandboxConfig;
  private readonly createVm: VmFactory;
  private server: Server | null = null;
  private connections = new Set<ClientConnection>();
  private vm: VmLike | null = null;
  private vmInfo: SupervisorVmStatus | null = null;
  private mounts: ResolvedMount[] = [];
  private sshAccess: SshAccessLike | null = null;
  private ingressAccess: IngressAccessLike | null = null;
  private activeExecs = new Map<number, AbortController>();
  private startPromise: Promise<void> | null = null;
  private lastError: string | null = null;
  private closed = false;
  private locked = false;
  private closeResolvers: Array<() => void> = [];

  constructor(options: SandboxSupervisorOptions) {
    this.configPath = path.resolve(options.configPath);
    this.socketPath = path.resolve(options.socketPath);
    this.logPath = `${this.socketPath}.log`;
    this.lockPath = `${this.socketPath}.lock`;
    this.hostEnv = options.hostEnv ?? process.env;
    this.homeDir = options.homeDir ?? homedir();
    this.createVm = options.createVm ?? (async (vmOptions) => (await VM.create(vmOptions)) as unknown as VmLike);
    this.config = loadConfigFile(this.configPath, { homeDir: this.homeDir });
  }

  private log(message: string): void {
    try {
      appendFileSync(this.logPath, `${new Date().toISOString()} ${message}\n`);
    } catch {
      // Logging must not break the supervisor.
    }
  }

  private debugLog = (component: string, message: string): void => {
    this.log(`[debug:${component}] ${message}`);
  };

  private acquireLock(): void {
    mkdirSync(path.dirname(this.socketPath), { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fd = openSync(this.lockPath, "wx", 0o600);
        writeFileSync(fd, `${process.pid}\n`);
        closeSync(fd);
        this.locked = true;
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "EEXIST") throw error;
        let alive = false;
        try {
          const pidText = readFileSync(this.lockPath, "utf8").trim();
          const pid = Number(pidText);
          if (Number.isInteger(pid) && pid > 0) {
            try {
              process.kill(pid, 0);
              alive = true;
            } catch (killError) {
              const killCode = (killError as NodeJS.ErrnoException).code;
              alive = killCode === "EPERM";
            }
          }
        } catch {
          alive = false;
        }
        if (alive) throw new Error(`another supervisor is already running (${this.lockPath})`);
        try {
          unlinkSync(this.lockPath);
        } catch {
          // Another process may have removed it.
        }
      }
    }
    throw new Error(`cannot acquire supervisor lock ${this.lockPath}`);
  }

  private releaseLock(): void {
    if (!this.locked) return;
    this.locked = false;
    try {
      unlinkSync(this.lockPath);
    } catch {
      // Ignore.
    }
  }

  async listen(): Promise<void> {
    this.acquireLock();
    try {
      try {
        unlinkSync(this.socketPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const server = createServer((socket) => this.handleConnection(socket));
      await new Promise<void>((resolvePromise, reject) => {
        server.once("error", reject);
        server.listen(this.socketPath, () => {
          server.off("error", reject);
          resolvePromise();
        });
      });
      chmodSync(this.socketPath, 0o600);
      this.server = server;
      this.log(`supervisor listening pid=${process.pid} config=${this.configPath}`);
    } catch (error) {
      this.releaseLock();
      throw error;
    }
  }

  waitForClose(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolvePromise) => this.closeResolvers.push(resolvePromise));
  }

  private handleConnection(socket: Socket): void {
    const connection: ClientConnection = { socket, execs: new Map() };
    this.connections.add(connection);
    const abortConnectionExecs = () => {
      for (const controller of connection.execs.values()) controller.abort();
      connection.execs.clear();
      this.connections.delete(connection);
    };
    socket.on("close", abortConnectionExecs);
    socket.on("error", () => abortConnectionExecs());
    const stopReading = attachRpcReader(
      socket,
      (message) => {
        if (!("method" in message) || typeof message.method !== "string") {
          const failure: RpcFailure = {
            id: message.id,
            ok: false,
            error: { code: "INVALID_REQUEST", message: "expected a request with a method" },
          };
          writeRpcMessage(socket, failure);
          return;
        }
        void this.handleRequest(connection, message.id, message.method, message.params).then(
          (outcome) => {
            const success: RpcSuccess = { id: message.id, ok: true, ...(outcome.result === undefined ? {} : { result: outcome.result }) };
            if (outcome.shutdown) {
              writeRpcMessage(socket, success, () => {
                void this.close();
              });
            } else {
              writeRpcMessage(socket, success);
            }
          },
          (error) => {
            writeRpcMessage(socket, { id: message.id, ok: false, error: errorPayload(error) } satisfies RpcFailure);
          },
        );
      },
      (error) => this.log(`rpc error: ${error.message}`),
    );
    socket.on("close", () => stopReading());
  }

  private status(): SupervisorStatus {
    return {
      supervisorPid: process.pid,
      configPath: this.configPath,
      socketPath: this.socketPath,
      vm: this.vmInfo,
      lastError: this.lastError,
      activeExecs: this.activeExecs.size,
      clients: this.connections.size,
    };
  }

  private requireVm(): VmLike {
    if (!this.vm) throw new RpcRemoteError("VM_NOT_RUNNING", "Gondolin VM is not running");
    return this.vm;
  }

  private async closeAuxiliary(): Promise<void> {
    const ssh = this.sshAccess;
    const ingress = this.ingressAccess;
    this.sshAccess = null;
    this.ingressAccess = null;
    if (ssh) {
      try {
        await ssh.close();
      } catch {
        // Ignore close failures.
      }
    }
    if (ingress) {
      try {
        await ingress.close();
      } catch {
        // Ignore close failures.
      }
    }
  }

  private async ensure(cwd: string): Promise<SupervisorStatus> {
    if (!path.isAbsolute(cwd)) throw new RpcRemoteError("INVALID_CWD", "cwd must be an absolute path");
    const normalized = path.resolve(cwd);
    if (this.vm) {
      if (!isCwdCovered(this.mounts, normalized)) {
        throw new RpcRemoteError(
          "CWD_NOT_MOUNTED",
          `cwd ${normalized} is not inside a mounted directory (${this.mounts.map((mount) => mount.path).join(", ")}). Add it to mounts and run /sandbox restart.`,
        );
      }
      return this.status();
    }
    if (this.startPromise) {
      await this.startPromise;
      if (!this.vm) throw new RpcRemoteError("VM_NOT_RUNNING", this.lastError ?? "Gondolin VM failed to start");
      if (!isCwdCovered(this.mounts, normalized)) {
        throw new RpcRemoteError(
          "CWD_NOT_MOUNTED",
          `VM started with different mounts (${this.mounts.map((mount) => mount.path).join(", ")}). Add ${normalized} to mounts or run /sandbox restart from this session.`,
        );
      }
      return this.status();
    }
    this.startPromise = this.startVm(normalized).finally(() => {
      this.startPromise = null;
    });
    await this.startPromise;
    return this.status();
  }

  private async startVm(cwd: string): Promise<void> {
    const mounts = resolveMountsForStart(this.config, cwd);
    if (!this.config.remote.enabled) {
      for (const mount of mounts) {
        let stat;
        try {
          stat = statSync(mount.path);
        } catch (error) {
          throw new Error(`mount directory ${mount.path} is not accessible: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (!stat.isDirectory()) throw new Error(`mount path ${mount.path} is not a directory`);
      }
    }
    const options = buildVmOptions(this.config, mounts, {
      hostEnv: this.hostEnv,
      homeDir: this.homeDir,
      debugLog: this.config.vm.debug === false ? undefined : this.debugLog,
    });
    let vm: VmLike | null = null;
    let sshAccess: SshAccessLike | null = null;
    let ingressAccess: IngressAccessLike | null = null;
    try {
      vm = await this.createVm(options);
      if (vm.start) await vm.start();
      const probe = await vm.exec(["/bin/sh", "-lc", "command -v bash || true"], { stdout: "buffer", stderr: "ignore" });
      const shellPath = String(probe.stdout ?? "").trim() || "/bin/sh";
      if (this.config.ssh.access.enabled) {
        if (!vm.enableSsh) throw new Error("VM implementation does not support SSH access");
        sshAccess = await vm.enableSsh({
          user: this.config.ssh.access.user,
          listenHost: this.config.ssh.access.listenHost,
          listenPort: this.config.ssh.access.listenPort,
        });
      }
      if (this.config.ingress.enabled) {
        if (!vm.enableIngress) throw new Error("VM implementation does not support ingress");
        ingressAccess = await vm.enableIngress({
          listenHost: this.config.ingress.listenHost,
          listenPort: this.config.ingress.listenPort,
          allowWebSockets: this.config.ingress.allowWebSockets,
        });
        if (this.config.ingress.routes.length > 0) {
          if (!vm.setIngressRoutes) throw new Error("VM implementation does not support ingress routes");
          vm.setIngressRoutes(this.config.ingress.routes.map((route) => ({ ...route })));
        }
      }
      this.vm = vm;
      this.mounts = mounts;
      this.sshAccess = sshAccess;
      this.ingressAccess = ingressAccess;
      this.lastError = null;
      this.vmInfo = {
        id: vm.id,
        state: "running",
        startedAt: Date.now(),
        mounts: mounts.map((mount) => mount.path),
        shellPath,
        network: {
          enabled: this.config.network.enabled,
          allowedHosts: [...this.config.network.http.allowedHosts],
          sshEgress: this.config.ssh.egress.enabled,
        },
        sshAccess: sshAccess
          ? { host: sshAccess.host, port: sshAccess.port, user: sshAccess.user, command: sshAccess.command }
          : null,
        ingress: ingressAccess ? { url: ingressAccess.url } : null,
        remote: this.config.remote.enabled,
        vmm: this.config.vm.vmm === "auto" ? "auto" : this.config.vm.vmm,
      };
      const maybeOnStop = (vm as unknown as { onStop?: (listener: (event: { reason?: string }) => void) => () => void }).onStop;
      if (typeof maybeOnStop === "function") {
        maybeOnStop.call(vm, (event) => {
          if (this.vm !== vm) return;
          this.vm = null;
          this.vmInfo = null;
          this.mounts = [];
          this.lastError = `VM stopped unexpectedly: ${event?.reason ?? "unknown"}`;
          void this.closeAuxiliary();
        });
      }
    } catch (error) {
      if (sshAccess) {
        try {
          await sshAccess.close();
        } catch {
          // Ignore cleanup failure.
        }
      }
      if (ingressAccess) {
        try {
          await ingressAccess.close();
        } catch {
          // Ignore cleanup failure.
        }
      }
      if (vm) {
        try {
          await vm.close();
        } catch {
          // Ignore cleanup failure.
        }
      }
      this.vm = null;
      this.vmInfo = null;
      this.mounts = [];
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private async stopVm(force: boolean): Promise<void> {
    if (!force && (this.activeExecs.size > 0 || this.startPromise)) {
      throw new RpcRemoteError("BUSY", "VM has active operations; wait for them to finish or use --force");
    }
    if (this.startPromise) await this.startPromise.catch(() => {});
    if (force) {
      for (const controller of this.activeExecs.values()) controller.abort();
    }
    await this.closeAuxiliary();
    const vm = this.vm;
    this.vm = null;
    this.vmInfo = null;
    this.mounts = [];
    this.lastError = null;
    if (vm) {
      try {
        await vm.close();
      } catch {
        // Closing is best effort during shutdown.
      }
    }
  }

  private async handleRequest(connection: ClientConnection, id: number, method: string, params: unknown): Promise<RequestOutcome> {
    const socket = connection.socket;
    const record = params === undefined ? {} : asRecord(params, "params");
    switch (method) {
      case "status":
        return { result: this.status() };
      case "ensure":
      case "start":
        return { result: await this.ensure(requiredString(record, "cwd")) };
      case "stop": {
        const force = optionalBoolean(record, "force");
        await this.stopVm(force);
        return { result: this.status(), shutdown: true };
      }
      case "fs.access": {
        const vm = this.requireVm();
        const mode = optionalNumber(record, "mode");
        await vm.fs.access(requiredString(record, "path"), mode === undefined ? undefined : { mode });
        return { result: null };
      }
      case "fs.readFile": {
        const vm = this.requireVm();
        const data = await vm.fs.readFile(requiredString(record, "path"), { encoding: null });
        return { result: { data: Buffer.from(data).toString("base64") } };
      }
      case "fs.writeFile": {
        const vm = this.requireVm();
        await vm.fs.writeFile(requiredString(record, "path"), requiredString(record, "content"), { encoding: "utf8" });
        return { result: null };
      }
      case "fs.mkdir": {
        const vm = this.requireVm();
        await vm.fs.mkdir(requiredString(record, "path"), { recursive: optionalBoolean(record, "recursive", false) });
        return { result: null };
      }
      case "fs.stat": {
        const vm = this.requireVm();
        const stat = await vm.fs.stat(requiredString(record, "path"));
        const result: FsStat = {
          isDirectory: stat.isDirectory(),
          isFile: stat.isFile(),
          isSymbolicLink: stat.isSymbolicLink(),
          size: stat.size,
        };
        return { result };
      }
      case "fs.listDir": {
        const vm = this.requireVm();
        return { result: await vm.fs.listDir(requiredString(record, "path")) };
      }
      case "exec.start": {
        const vm = this.requireVm();
        const command = requiredString(record, "command");
        const cwd = path.resolve(requiredString(record, "cwd"));
        if (!isCwdCovered(this.mounts, cwd)) {
          throw new RpcRemoteError("CWD_NOT_MOUNTED", `cwd ${cwd} is not inside a mounted directory`);
        }
        const shellPath = this.vmInfo?.shellPath ?? "/bin/sh";
        const controller = new AbortController();
        this.activeExecs.set(id, controller);
        connection.execs.set(id, controller);
        const abortOnClose = () => controller.abort();
        socket.once("close", abortOnClose);
        try {
          const proc = vm.exec([shellPath, "-lc", command], {
            cwd,
            stdout: "pipe",
            stderr: "pipe",
            signal: controller.signal,
          });
          for await (const chunk of proc.output()) {
            if (socket.destroyed) {
              controller.abort();
              break;
            }
            const event: RpcDataEvent = {
              id,
              event: "data",
              stream: chunk.stream === "stderr" ? "stderr" : "stdout",
              data: Buffer.from(chunk.data).toString("base64"),
            };
            writeRpcMessage(socket, event);
          }
          const result = await proc;
          return { result: { exitCode: result.exitCode ?? null } };
        } catch (error) {
          if (controller.signal.aborted) throw new RpcRemoteError("ABORTED", "exec aborted");
          throw error;
        } finally {
          socket.off("close", abortOnClose);
          this.activeExecs.delete(id);
          connection.execs.delete(id);
        }
      }
      case "exec.cancel": {
        const targetId = optionalNumber(record, "id");
        if (targetId !== undefined) {
          const controller = connection.execs.get(targetId);
          controller?.abort();
        }
        return { result: null };
      }
      default:
        throw new RpcRemoteError("UNKNOWN_METHOD", `unknown method ${method}`);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.vm) {
      await this.stopVm(true).catch(() => {});
    }
    await this.closeAuxiliary();
    for (const connection of this.connections) connection.socket.destroy();
    this.connections.clear();
    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    }
    try {
      unlinkSync(this.socketPath);
    } catch {
      // Ignore.
    }
    this.releaseLock();
    for (const resolvePromise of this.closeResolvers.splice(0)) resolvePromise();
  }
}

function parseArgs(argv: string[]): { configPath: string; socketPath: string } {
  let configPath: string | undefined;
  let socketPath: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--config") configPath = argv[++index];
    else if (arg === "--socket") socketPath = argv[++index];
  }
  if (!configPath || !socketPath) throw new Error("usage: supervisor.ts --config PATH --socket PATH");
  return { configPath, socketPath };
}

async function main(): Promise<void> {
  const { configPath, socketPath } = parseArgs(process.argv.slice(2));
  const logPath = `${path.resolve(socketPath)}.log`;
  try {
    const supervisor = new SandboxSupervisor({ configPath, socketPath });
    await supervisor.listen();
    const shutdown = () => {
      void supervisor.close().finally(() => process.exit(0));
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
    await supervisor.waitForClose();
    process.exit(0);
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    try {
      mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
      appendFileSync(logPath, `${new Date().toISOString()} supervisor error: ${message}\n`);
    } catch {
      // Nothing else to do.
    }
    process.exit(1);
  }
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void main();
}
