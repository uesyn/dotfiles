import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { installGondolinSandbox } from "../src/index.ts";
import type { SandboxClientApi } from "../src/client.ts";
import type { FsStat, SupervisorStatus } from "../src/rpc.ts";

const workspace = path.posix.join(tmpdir(), "pi-gondolin-extension-test", "workspace");

function makeStatus(id = "vm-1234567890"): SupervisorStatus {
  return {
    supervisorPid: 4242,
    configPath: path.posix.join(tmpdir(), "config.json"),
    socketPath: path.posix.join(tmpdir(), "gondolin.sock"),
    vm: {
      id,
      state: "running",
      startedAt: 1000,
      mounts: [workspace],
      shellPath: "/bin/bash",
      network: { enabled: false, allowedHosts: [], sshEgress: false },
      sshAccess: null,
      ingress: null,
      remote: false,
      vmm: "auto",
    },
    lastError: null,
    activeExecs: 0,
    clients: 1,
  };
}

function createFakeClient() {
  const files = new Map<string, Buffer>([[path.posix.join(workspace, "hello.txt"), Buffer.from("hello\nworld\n")]]);
  const dirs = new Set<string>(["/", workspace]);
  const ensureCalls: string[] = [];
  const stopCalls: boolean[] = [];
  const restartCalls: Array<{ cwd: string; force: boolean }> = [];
  let disconnectCount = 0;
  let currentStatus: SupervisorStatus | null = null;
  let ensureError: Error | null = null;
  const mkdirp = (dir: string) => {
    let current = dir;
    while (current !== "/" && current !== ".") {
      dirs.add(current);
      const parent = path.posix.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };
  const api: SandboxClientApi = {
    async ensure(cwd) {
      ensureCalls.push(cwd);
      if (ensureError) throw ensureError;
      if (!currentStatus) currentStatus = makeStatus();
      return currentStatus;
    },
    async status() {
      return currentStatus;
    },
    async stop(force = false) {
      stopCalls.push(force);
      currentStatus = null;
    },
    async restart(cwd, force = false) {
      restartCalls.push({ cwd, force });
      currentStatus = makeStatus("vm-restarted");
      return currentStatus;
    },
    async disconnect() {
      disconnectCount++;
    },
    async fsAccess(filePath) {
      if (!files.has(filePath) && !dirs.has(filePath)) throw new Error(`ENOENT: ${filePath}`);
    },
    async fsReadFile(filePath) {
      const data = files.get(filePath);
      if (!data) throw new Error(`ENOENT: ${filePath}`);
      return Buffer.from(data);
    },
    async fsWriteFile(filePath, content) {
      mkdirp(path.posix.dirname(filePath));
      files.set(filePath, Buffer.from(content, "utf8"));
    },
    async fsMkdir(dirPath, options) {
      if (options?.recursive) mkdirp(dirPath);
      else dirs.add(dirPath);
    },
    async fsStat(filePath): Promise<FsStat> {
      if (files.has(filePath)) {
        return { isDirectory: false, isFile: true, isSymbolicLink: false, size: files.get(filePath)!.length };
      }
      if (dirs.has(filePath)) return { isDirectory: true, isFile: false, isSymbolicLink: false, size: 0 };
      throw new Error(`ENOENT: ${filePath}`);
    },
    async fsListDir(dirPath) {
      if (!dirs.has(dirPath)) throw new Error(`ENOENT: ${dirPath}`);
      const prefix = dirPath.endsWith("/") ? dirPath : `${dirPath}/`;
      const found = new Set<string>();
      for (const entry of [...files.keys(), ...dirs]) {
        if (!entry.startsWith(prefix)) continue;
        const rest = entry.slice(prefix.length);
        if (rest) found.add(rest.split("/")[0]);
      }
      return [...found].sort();
    },
    async exec(command, cwd, options) {
      options.onData(Buffer.from(`out:${command}@${cwd}\n`));
      return { exitCode: 0 };
    },
  };
  return {
    api,
    files,
    ensureCalls,
    stopCalls,
    restartCalls,
    get disconnectCount() {
      return disconnectCount;
    },
    get currentStatus() {
      return currentStatus;
    },
    set currentStatus(value: SupervisorStatus | null) {
      currentStatus = value;
    },
    set ensureError(value: Error | null) {
      ensureError = value;
    },
  };
}

function createMock(client: SandboxClientApi) {
  const tools = new Map<string, any>();
  const commands = new Map<string, any>();
  const handlers = new Map<string, any[]>();
  const notifications: Array<{ message: string; kind: string }> = [];
  const statuses: string[] = [];
  let idle = true;
  const api = {
    events: createEventBus(),
    getSettings: () => ({}),
    registerTool: (tool: any) => tools.set(tool.name, tool),
    registerCommand: (name: string, value: any) => commands.set(name, value.handler),
    on: (name: string, handler: any) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd: workspace,
    hasUI: true,
    isIdle: () => idle,
    hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => "s", getSessionFile: () => undefined },
    ui: {
      notify: (message: string, kind?: string) => notifications.push({ message, kind: kind ?? "info" }),
      setStatus: (_key: string, text?: string) => statuses.push(text ?? ""),
      theme: { fg: (_color: string, text: string) => text },
    },
  } as unknown as ExtensionContext & ExtensionCommandContext;
  installGondolinSandbox(api, { client });
  return {
    tools,
    notifications,
    statuses,
    ctx,
    idle: (value: boolean) => {
      idle = value;
    },
    command: (args: string) => commands.get("sandbox")(args, ctx),
    emit: async (name: string, event: Record<string, unknown> = {}) => {
      let value: unknown;
      for (const handler of handlers.get(name) ?? []) value = await handler(event, ctx);
      return value;
    },
    handlerCount: (name: string) => handlers.get(name)?.length ?? 0,
  };
}

test("registers all routed tools, user_bash and sandbox command", () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  assert.deepEqual([...mock.tools.keys()].sort(), ["bash", "edit", "find", "grep", "ls", "read", "write"]);
  assert.equal(mock.handlerCount("user_bash"), 1);
  assert.equal(mock.handlerCount("session_start"), 1);
  assert.equal(mock.handlerCount("session_shutdown"), 1);
  assert.equal(mock.tools.get("read").promptSnippet, "Read file contents");
  assert.equal(mock.tools.get("bash").promptSnippet, "Execute bash commands (ls, grep, find, etc.)");
});

test("session_start reads status without starting the VM", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  await mock.emit("session_start");
  assert.deepEqual(fake.ensureCalls, []);
  assert.equal(mock.statuses.at(-1), "Gondolin: stopped");
});

test("read, write, edit and bash route through the VM client at the same path", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  const read = await mock.tools.get("read").execute("r", { path: "hello.txt" }, undefined, undefined, mock.ctx);
  assert.match(read.content[0].text, /hello/);
  assert.deepEqual(fake.ensureCalls.at(-1), workspace);

  await mock.tools.get("write").execute("w", { path: "new.txt", content: "written" }, undefined, undefined, mock.ctx);
  assert.equal(fake.files.get(path.posix.join(workspace, "new.txt"))?.toString(), "written");

  await mock.tools.get("edit").execute("e", {
    path: "new.txt",
    edits: [{ oldText: "written", newText: "edited" }],
  }, undefined, undefined, mock.ctx);
  assert.equal(fake.files.get(path.posix.join(workspace, "new.txt"))?.toString(), "edited");

  const bash = await mock.tools.get("bash").execute("b", { command: "echo hi" }, undefined, undefined, mock.ctx);
  assert.match(bash.content[0].text, /out:echo hi@/);
  assert.deepEqual(fake.ensureCalls.slice(-1), [workspace]);
});

test("ls, find and grep use the VM filesystem", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  const ls = await mock.tools.get("ls").execute("l", { path: "." }, undefined, undefined, mock.ctx);
  assert.match(ls.content[0].text, /hello\.txt/);
  const find = await mock.tools.get("find").execute("f", { pattern: "*.txt" }, undefined, undefined, mock.ctx);
  assert.match(find.content[0].text, /hello\.txt/);
  const grep = await mock.tools.get("grep").execute("g", { pattern: "world" }, undefined, undefined, mock.ctx);
  assert.match(grep.content[0].text, /hello\.txt:2: world/);
});

test("user_bash auto-starts and returns VM operations", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  const result = await mock.emit("user_bash", { command: "pwd", cwd: workspace, excludeFromContext: false });
  assert.ok(result && typeof result === "object" && "operations" in result);
  const chunks: string[] = [];
  const execResult = await result.operations.exec("pwd", workspace, { onData: (data: Buffer) => chunks.push(data.toString()) });
  assert.equal(execResult.exitCode, 0);
  assert.match(chunks.join(""), /out:pwd@/);
  assert.deepEqual(fake.ensureCalls, [workspace]);
});

test("slash commands start, inspect, stop and restart the shared VM", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  await mock.command("status");
  assert.match(mock.notifications.at(-1).message, /stopped/);

  await mock.command("start");
  assert.match(mock.notifications.at(-1).message, /vm-1234567890/);
  assert.deepEqual(fake.ensureCalls.length, 1);

  await mock.command("status");
  assert.match(mock.notifications.at(-1).message, /Mounts: /);

  mock.idle(false);
  await mock.command("stop");
  assert.match(mock.notifications.at(-1).message, /Wait until Pi is idle/);
  assert.deepEqual(fake.stopCalls, []);

  mock.idle(true);
  await mock.command("stop --force");
  assert.deepEqual(fake.stopCalls, [true]);
  assert.match(mock.notifications.at(-1).message, /stopped/);

  await mock.command("restart");
  assert.deepEqual(fake.restartCalls, [{ cwd: workspace, force: false }]);
  assert.match(mock.notifications.at(-1).message, /vm-restarted/);

  await mock.command("bogus");
  assert.match(mock.notifications.at(-1).message, /Usage: \/sandbox/);
});

test("session_shutdown disconnects the client without stopping the VM", async () => {
  const fake = createFakeClient();
  const mock = createMock(fake.api);
  await mock.command("start");
  await mock.emit("session_shutdown");
  assert.equal(fake.disconnectCount, 1);
  assert.deepEqual(fake.stopCalls, []);
  assert.equal(mock.statuses.at(-1), "");
});

test("tool calls fail closed when ensure fails", async () => {
  const fake = createFakeClient();
  fake.ensureError = new Error("supervisor unavailable");
  const mock = createMock(fake.api);
  await assert.rejects(
    mock.tools.get("read").execute("r", { path: "hello.txt" }, undefined, undefined, mock.ctx),
    /supervisor unavailable/,
  );
});
