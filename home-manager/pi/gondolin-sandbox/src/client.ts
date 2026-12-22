import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { defaultConfigPath } from "./config.ts";
import {
  RpcRemoteError,
  attachRpcReader,
  writeRpcMessage,
  type FsStat,
  type RpcDataEvent,
  type RpcErrorPayload,
  type RpcMessage,
  type RpcRequest,
  type SupervisorStatus,
} from "./rpc.ts";

export type RuntimePaths = {
  runtimeDir: string;
  socketPath: string;
  logPath: string;
  lockPath: string;
};

export function getRuntimePaths(configPath: string, env: NodeJS.ProcessEnv = process.env): RuntimePaths {
  const uid = process.getuid?.() ?? "user";
  const runtimeDir = env.PI_GONDOLIN_SANDBOX_RUNTIME_DIR
    ? resolve(env.PI_GONDOLIN_SANDBOX_RUNTIME_DIR)
    : env.XDG_RUNTIME_DIR && env.XDG_RUNTIME_DIR.length > 0
      ? join(env.XDG_RUNTIME_DIR, "pi-gondolin-sandbox")
      : join(tmpdir(), `pi-gondolin-sandbox-${uid}`);
  const hash = createHash("sha256").update(resolve(configPath)).digest("hex").slice(0, 16);
  const socketPath = join(runtimeDir, `gondolin-${hash}.sock`);
  return {
    runtimeDir,
    socketPath,
    logPath: `${socketPath}.log`,
    lockPath: `${socketPath}.lock`,
  };
}

export type ExecOptionsLike = {
  onData: (data: Buffer) => void;
  signal?: AbortSignal;
  timeout?: number;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onEvent?: (event: RpcDataEvent) => void;
};

export class RpcConnection {
  private socket: Socket;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private closed = false;
  private closeWaiters: Array<() => void> = [];

  private constructor(socket: Socket) {
    this.socket = socket;
    attachRpcReader(
      socket,
      (message) => this.handleMessage(message),
      (error) => this.handleClose(error),
    );
    socket.on("close", () => this.handleClose());
    socket.on("error", (error) => this.handleClose(error));
  }

  static connect(socketPath: string, timeoutMs = 2000): Promise<RpcConnection> {
    return new Promise((resolvePromise, reject) => {
      const socket = connect(socketPath);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`timed out connecting to ${socketPath}`));
      }, timeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolvePromise(new RpcConnection(socket));
      });
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private handleMessage(message: RpcMessage): void {
    if ("event" in message && message.event === "data") {
      this.pending.get(message.id)?.onEvent?.(message);
      return;
    }
    if (!("id" in message)) return;
    if ("ok" in message) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new RpcRemoteError(message.error.code, message.error.message));
    }
  }

  private handleClose(error?: Error): void {
    if (this.closed) return;
    this.closed = true;
    const reason = error ? new Error(`supervisor connection closed: ${error.message}`) : new Error("supervisor connection closed");
    for (const pending of this.pending.values()) pending.reject(reason);
    this.pending.clear();
    for (const waiter of this.closeWaiters.splice(0)) waiter();
  }

  waitForClose(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolvePromise) => this.closeWaiters.push(resolvePromise));
  }

  beginRequest(method: string, params?: unknown, onEvent?: (event: RpcDataEvent) => void): { id: number; promise: Promise<unknown> } {
    if (this.closed) throw new Error("supervisor connection is closed");
    const id = this.nextId++;
    const promise = new Promise<unknown>((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject, onEvent });
    });
    const request: RpcRequest = { id, method, ...(params === undefined ? {} : { params }) };
    if (!writeRpcMessage(this.socket, request)) {
      this.pending.delete(id);
      throw new Error("cannot write to supervisor connection");
    }
    return { id, promise };
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    const { promise } = this.beginRequest(method, params);
    return (await promise) as T;
  }

  cancelRequest(id: number): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
  }

  close(): void {
    if (!this.socket.destroyed) this.socket.destroy();
    this.handleClose();
  }
}

export type SupervisorClientOptions = {
  configPath?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  spawnWaitMs?: number;
  supervisorPath?: string;
};

export interface SandboxClientApi {
  ensure(cwd: string): Promise<SupervisorStatus>;
  status(): Promise<SupervisorStatus | null>;
  stop(force?: boolean): Promise<void>;
  restart(cwd: string, force?: boolean): Promise<SupervisorStatus>;
  disconnect(): Promise<void>;
  fsAccess(path: string, mode?: number): Promise<void>;
  fsReadFile(path: string): Promise<Buffer>;
  fsWriteFile(path: string, content: string): Promise<void>;
  fsMkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  fsStat(path: string): Promise<FsStat>;
  fsListDir(path: string): Promise<string[]>;
  exec(command: string, cwd: string, options: ExecOptionsLike): Promise<{ exitCode: number | null }>;
}

export class SupervisorClient implements SandboxClientApi {
  readonly configPath: string;
  readonly homeDir: string;
  readonly env: NodeJS.ProcessEnv;
  private readonly spawnWaitMs: number;
  private readonly supervisorPath: string;
  private connection: RpcConnection | null = null;
  private connecting: Promise<RpcConnection> | null = null;

  constructor(options: SupervisorClientOptions = {}) {
    this.homeDir = options.homeDir ?? homedir();
    this.env = options.env ?? process.env;
    this.configPath = options.configPath ?? defaultConfigPath(this.env, this.homeDir);
    this.spawnWaitMs = options.spawnWaitMs ?? 10000;
    this.supervisorPath = options.supervisorPath ?? fileURLToPath(new URL("./supervisor.ts", import.meta.url));
  }

  async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = null;
    connection?.close();
  }

  private async connectExisting(): Promise<RpcConnection | null> {
    if (this.connection && !this.connection.isClosed) return this.connection;
    this.connection = null;
    const paths = getRuntimePaths(this.configPath, this.env);
    try {
      const connection = await RpcConnection.connect(paths.socketPath, 500);
      this.connection = connection;
      return connection;
    } catch {
      return null;
    }
  }

  private spawnSupervisor(): void {
    const paths = getRuntimePaths(this.configPath, this.env);
    mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o700 });
    const child = spawn(process.execPath, [this.supervisorPath, "--config", this.configPath, "--socket", paths.socketPath], {
      detached: true,
      stdio: "ignore",
      env: this.env,
    });
    child.unref();
  }

  private async connectOrSpawn(): Promise<RpcConnection> {
    if (this.connection && !this.connection.isClosed) return this.connection;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const existing = await this.connectExisting();
      if (existing) return existing;
      this.spawnSupervisor();
      const deadline = Date.now() + this.spawnWaitMs;
      let lastError: unknown;
      while (Date.now() < deadline) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
        const connection = await this.connectExisting();
        if (connection) return connection;
        lastError = new Error("supervisor did not open its socket");
      }
      const paths = getRuntimePaths(this.configPath, this.env);
      let logTail = "";
      if (existsSync(paths.logPath)) {
        try {
          logTail = readFileSync(paths.logPath, "utf8").trim().split("\n").slice(-5).join("\n");
        } catch {
          // ignore log read failure
        }
      }
      const detail = logTail ? `\n${logTail}` : lastError instanceof Error ? `\n${lastError.message}` : "";
      throw new Error(`Gondolin supervisor is not available at ${paths.socketPath}${detail}`);
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async useConnection(): Promise<RpcConnection> {
    if (this.connection && !this.connection.isClosed) return this.connection;
    throw new Error("Gondolin VM is not connected; call ensure() first");
  }

  async status(): Promise<SupervisorStatus | null> {
    const connection = await this.connectExisting();
    if (!connection) return null;
    return connection.request<SupervisorStatus>("status");
  }

  async ensure(cwd: string): Promise<SupervisorStatus> {
    const connection = await this.connectOrSpawn();
    return connection.request<SupervisorStatus>("ensure", { cwd: resolve(cwd) });
  }

  async stop(force = false): Promise<void> {
    const connection = await this.connectExisting();
    if (!connection) return;
    const closed = connection.waitForClose();
    await connection.request("stop", { force });
    await Promise.race([closed, new Promise((resolvePromise) => setTimeout(resolvePromise, 1000))]);
    if (this.connection === connection) this.connection = null;
    connection.close();
    const paths = getRuntimePaths(this.configPath, this.env);
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && existsSync(paths.lockPath)) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
    }
  }

  async restart(cwd: string, force = false): Promise<SupervisorStatus> {
    await this.stop(force);
    return this.ensure(cwd);
  }

  async fsAccess(path: string, mode?: number): Promise<void> {
    const connection = await this.useConnection();
    await connection.request("fs.access", { path, ...(mode === undefined ? {} : { mode }) });
  }

  async fsReadFile(path: string): Promise<Buffer> {
    const connection = await this.useConnection();
    const result = await connection.request<{ data: string }>("fs.readFile", { path });
    return Buffer.from(result.data, "base64");
  }

  async fsWriteFile(path: string, content: string): Promise<void> {
    const connection = await this.useConnection();
    await connection.request("fs.writeFile", { path, content });
  }

  async fsMkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    const connection = await this.useConnection();
    await connection.request("fs.mkdir", { path, ...(options?.recursive === undefined ? {} : { recursive: options.recursive }) });
  }

  async fsStat(path: string): Promise<FsStat> {
    const connection = await this.useConnection();
    return connection.request<FsStat>("fs.stat", { path });
  }

  async fsListDir(path: string): Promise<string[]> {
    const connection = await this.useConnection();
    return connection.request<string[]>("fs.listDir", { path });
  }

  async exec(command: string, cwd: string, options: ExecOptionsLike): Promise<{ exitCode: number | null }> {
    const connection = await this.useConnection();
    const { id, promise } = connection.beginRequest("exec.start", { command, cwd }, (event) => {
      if (event.stream === "stdout" || event.stream === "stderr") {
        options.onData(Buffer.from(event.data, "base64"));
      }
    });
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const cancelRemote = () => {
      if (connection.isClosed) return;
      void connection.request("exec.cancel", { id }).catch(() => {});
    };
    const rejectWith = (error: Error, cancel: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      connection.cancelRequest(id);
      if (cancel) cancelRemote();
      rejectPromise(error);
    };
    let rejectPromise!: (error: Error) => void;
    const guarded = new Promise<{ exitCode: number | null }>((resolvePromise, reject) => {
      rejectPromise = reject;
      promise.then(
        (result) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          options.signal?.removeEventListener("abort", onAbort);
          resolvePromise(result as { exitCode: number | null });
        },
        (error) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          options.signal?.removeEventListener("abort", onAbort);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
    const onAbort = () => rejectWith(new Error("aborted"), true);
    if (options.signal?.aborted) {
      rejectWith(new Error("aborted"), true);
      return guarded;
    }
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.timeout && options.timeout > 0) {
      timer = setTimeout(() => rejectWith(new Error(`timeout:${options.timeout}`), true), options.timeout * 1000);
    }
    return guarded;
  }
}

export function isRpcError(error: unknown): error is RpcRemoteError {
  return error instanceof RpcRemoteError;
}

export type { RpcErrorPayload };
