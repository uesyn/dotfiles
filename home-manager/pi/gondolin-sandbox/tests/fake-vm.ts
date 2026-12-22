import path from "node:path";
import type { VMOptions } from "@earendil-works/gondolin";
import type { VmFactory, VmLike } from "../src/supervisor.ts";

export type FakeVmRecord = {
  id: string;
  options: VMOptions;
  files: Map<string, Buffer>;
  dirs: Set<string>;
  closed: boolean;
  sshAccess: { closeCount: number } | null;
  ingressAccess: { closeCount: number } | null;
};

export function createFakeVmFactory(options: { startFailure?: string } = {}) {
  let createCount = 0;
  const records: FakeVmRecord[] = [];
  const factory: VmFactory = async (vmOptions: VMOptions) => {
    createCount++;
    if (options.startFailure) throw new Error(options.startFailure);
    const id = `vm-${createCount}`;
    const files = new Map<string, Buffer>();
    const dirs = new Set<string>(["/"]);
    for (const mountPath of Object.keys(vmOptions.vfs?.mounts ?? {})) {
      dirs.add(mountPath);
    }
    const record: FakeVmRecord = {
      id,
      options: vmOptions,
      files,
      dirs,
      closed: false,
      sshAccess: null,
      ingressAccess: null,
    };
    const ensureDirs = (filePath: string) => {
      let current = path.posix.dirname(filePath);
      while (current !== "/" && current !== ".") {
        dirs.add(current);
        const parent = path.posix.dirname(current);
        if (parent === current) break;
        current = parent;
      }
    };
    const exists = (filePath: string) => files.has(filePath) || dirs.has(filePath);
    const vm: VmLike = {
      id,
      fs: {
        async access(filePath) {
          if (!exists(filePath)) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: "ENOENT" });
        },
        async mkdir(dirPath, opts) {
          if (opts?.recursive) ensureDirs(path.posix.join(dirPath, "x"));
          else if (!dirs.has(path.posix.dirname(dirPath))) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
          dirs.add(dirPath);
        },
        async listDir(dirPath) {
          if (!dirs.has(dirPath)) throw Object.assign(new Error(`ENOENT: ${dirPath}`), { code: "ENOENT" });
          const prefix = dirPath.endsWith("/") ? dirPath : `${dirPath}/`;
          const names = new Set<string>();
          for (const entry of [...files.keys(), ...dirs]) {
            if (!entry.startsWith(prefix)) continue;
            const rest = entry.slice(prefix.length);
            if (!rest) continue;
            names.add(rest.split("/")[0]);
          }
          return [...names].sort();
        },
        async stat(filePath) {
          if (files.has(filePath)) {
            const data = files.get(filePath)!;
            return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, size: data.length };
          }
          if (dirs.has(filePath)) {
            return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, size: 0 };
          }
          throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: "ENOENT" });
        },
        async readFile(filePath) {
          const data = files.get(filePath);
          if (!data) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: "ENOENT" });
          return Buffer.from(data);
        },
        async writeFile(filePath, data) {
          if (!dirs.has(path.posix.dirname(filePath))) {
            throw Object.assign(new Error(`ENOENT: ${path.posix.dirname(filePath)}`), { code: "ENOENT" });
          }
          files.set(filePath, Buffer.from(data, "utf8"));
        },
      },
      exec(command, execOptions) {
        const text = Array.isArray(command) ? command.join(" ") : String(command);
        const isProbe = text.includes("command -v bash");
        const signal = execOptions?.signal as AbortSignal | undefined;
        const promise = (async () => {
          if (isProbe) return { exitCode: 0, stdout: "/bin/bash\n" };
          if (text.includes("hang")) {
            await new Promise<void>((_resolve, reject) => {
              if (signal?.aborted) {
                reject(new Error("exec aborted"));
                return;
              }
              const onAbort = () => {
                signal?.removeEventListener("abort", onAbort);
                reject(new Error("exec aborted"));
              };
              signal?.addEventListener("abort", onAbort, { once: true });
            });
          }
          return { exitCode: 0, stdout: `ran ${text}` };
        })();
        return {
          output: async function* () {
            if (!isProbe && !text.includes("hang")) {
              yield { stream: "stdout" as const, data: Buffer.from(`out:${text}\n`) };
            }
          },
          then(onFulfilled, onRejected) {
            return promise.then(onFulfilled, onRejected);
          },
        };
      },
      async start() {},
      async close() {
        record.closed = true;
      },
      async enableSsh(sshOptions) {
        const access = {
          host: "127.0.0.1",
          port: 2222,
          user: sshOptions?.user ?? "root",
          command: `ssh -p 2222 ${sshOptions?.user ?? "root"}@127.0.0.1`,
          closeCount: 0,
          async close() {
            access.closeCount++;
          },
        };
        record.sshAccess = access;
        return access;
      },
      async enableIngress() {
        const access = {
          url: "http://127.0.0.1:18080",
          closeCount: 0,
          async close() {
            access.closeCount++;
          },
        };
        record.ingressAccess = access;
        return access;
      },
      setIngressRoutes() {},
    };
    records.push(record);
    return vm;
  };
  return {
    factory,
    get createCount() {
      return createCount;
    },
    records,
  };
}
