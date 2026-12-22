import { createInterface } from "node:readline";
import type { Duplex } from "node:stream";

export type RpcErrorPayload = {
  code: string;
  message: string;
};

export type RpcRequest = {
  id: number;
  method: string;
  params?: unknown;
};

export type RpcSuccess = {
  id: number;
  ok: true;
  result?: unknown;
};

export type RpcFailure = {
  id: number;
  ok: false;
  error: RpcErrorPayload;
};

export type RpcDataEvent = {
  id: number;
  event: "data";
  stream: "stdout" | "stderr";
  data: string;
};

export type RpcMessage = RpcRequest | RpcSuccess | RpcFailure | RpcDataEvent;

export type SupervisorVmStatus = {
  id: string;
  state: "running";
  startedAt: number;
  mounts: string[];
  shellPath: string;
  network: {
    enabled: boolean;
    allowedHosts: string[];
    sshEgress: boolean;
  };
  sshAccess: {
    host: string;
    port: number;
    user: string;
    command: string;
  } | null;
  ingress: {
    url: string;
  } | null;
  remote: boolean;
  vmm: string;
};

export type SupervisorStatus = {
  supervisorPid: number;
  configPath: string;
  socketPath: string;
  vm: SupervisorVmStatus | null;
  lastError: string | null;
  activeExecs: number;
  clients: number;
};

export type FsStat = {
  isDirectory: boolean;
  isFile: boolean;
  isSymbolicLink: boolean;
  size: number;
};

export class RpcRemoteError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "RpcRemoteError";
    this.code = code;
  }
}

export function writeRpcMessage(socket: Duplex, message: RpcMessage, callback?: (error?: Error | null) => void): boolean {
  if (socket.destroyed || !socket.writable) return false;
  const line = `${JSON.stringify(message)}\n`;
  return callback ? socket.write(line, callback) : socket.write(line);
}

export function attachRpcReader(socket: Duplex, onMessage: (message: RpcMessage) => void, onError?: (error: Error) => void): () => void {
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (line.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      onError?.(new Error(`invalid RPC message: ${error instanceof Error ? error.message : String(error)}`));
      return;
    }
    if (typeof parsed !== "object" || parsed === null || typeof (parsed as { id?: unknown }).id !== "number") {
      onError?.(new Error("invalid RPC message shape"));
      return;
    }
    onMessage(parsed as RpcMessage);
  });
  lines.on("error", (error) => onError?.(error));
  return () => lines.close();
}
