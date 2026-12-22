import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getRuntimePaths, RpcConnection, SupervisorClient } from "../src/client.ts";
import { SandboxSupervisor } from "../src/supervisor.ts";
import { createFakeVmFactory } from "./fake-vm.ts";

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 2000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error("timed out waiting for condition");
}

test("two clients share one VM, one create, and disconnecting a client does not stop it", async () => {
  await withTempDir("pi-gondolin-shared-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, "{}");
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const paths = getRuntimePaths(configPath, env);
    const fake = createFakeVmFactory();
    const supervisor = new SandboxSupervisor({
      configPath,
      socketPath: paths.socketPath,
      hostEnv: env,
      homeDir,
      createVm: fake.factory,
    });
    await supervisor.listen();
    try {
      const clientA = new SupervisorClient({ configPath, homeDir, env });
      const clientB = new SupervisorClient({ configPath, homeDir, env });
      const statusA = await clientA.ensure(workspace);
      const statusB = await clientB.ensure(workspace);
      assert.equal(fake.createCount, 1);
      assert.equal(statusA.vm?.id, "vm-1");
      assert.equal(statusB.vm?.id, "vm-1");
      assert.deepEqual(statusB.vm?.mounts, [workspace]);
      const mountOptions = fake.records[0].options;
      assert.deepEqual(Object.keys(mountOptions.vfs?.mounts ?? {}), [workspace]);
      assert.equal(mountOptions.env?.HOME, homeDir);
      assert.equal(statusB.vm?.shellPath, "/bin/bash");

      const file = join(workspace, "note.txt");
      await clientA.fsWriteFile(file, "shared");
      assert.equal((await clientB.fsReadFile(file)).toString("utf8"), "shared");
      await clientA.disconnect();
      const stillRunning = await clientB.status();
      assert.equal(stillRunning?.vm?.id, "vm-1");
      assert.equal(fake.records[0].closed, false);
      await clientB.disconnect();
      assert.equal(fake.records[0].closed, false);
    } finally {
      await supervisor.close();
    }
  });
});

test("first ensure failure is reported and the next ensure retries auto-start", async () => {
  await withTempDir("pi-gondolin-retry-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, "{}");
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const paths = getRuntimePaths(configPath, env);
    const failure = { startFailure: "first boot failed" as string | undefined };
    const fake = createFakeVmFactory(failure);
    const supervisor = new SandboxSupervisor({
      configPath,
      socketPath: paths.socketPath,
      hostEnv: env,
      homeDir,
      createVm: fake.factory,
    });
    await supervisor.listen();
    try {
      const client = new SupervisorClient({ configPath, homeDir, env });
      await assert.rejects(client.ensure(workspace), /first boot failed/);
      const failedStatus = await client.status();
      assert.equal(failedStatus?.vm, null);
      assert.match(failedStatus?.lastError ?? "", /first boot failed/);
      failure.startFailure = undefined;
      const status = await client.ensure(workspace);
      assert.match(status.vm?.id ?? "", /^vm-/);
      assert.equal(status.vm?.state, "running");
      assert.equal(fake.createCount, 2);
      await client.disconnect();
    } finally {
      await supervisor.close();
    }
  });
});

test("a session cwd outside the running VM mounts fails closed", async () => {
  await withTempDir("pi-gondolin-cwd-", async (dir) => {
    const homeDir = join(dir, "home");
    const inside = join(homeDir, "src", "project");
    const outside = join(dir, "other");
    await mkdir(inside, { recursive: true });
    await mkdir(outside, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, JSON.stringify({ mounts: ["~/src"] }));
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const paths = getRuntimePaths(configPath, env);
    const fake = createFakeVmFactory();
    const supervisor = new SandboxSupervisor({
      configPath,
      socketPath: paths.socketPath,
      hostEnv: env,
      homeDir,
      createVm: fake.factory,
    });
    await supervisor.listen();
    try {
      const client = new SupervisorClient({ configPath, homeDir, env });
      const status = await client.ensure(inside);
      assert.deepEqual(status.vm?.mounts, [join(homeDir, "src")]);
      await assert.rejects(client.ensure(outside), /not inside a mounted directory/);
      assert.equal(fake.createCount, 1);
      await client.disconnect();
    } finally {
      await supervisor.close();
    }
  });
});

test("stop refuses while an exec is active, and force aborts and closes", async () => {
  await withTempDir("pi-gondolin-busy-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, "{}");
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const paths = getRuntimePaths(configPath, env);
    const fake = createFakeVmFactory();
    const supervisor = new SandboxSupervisor({
      configPath,
      socketPath: paths.socketPath,
      hostEnv: env,
      homeDir,
      createVm: fake.factory,
    });
    await supervisor.listen();
    try {
      const clientA = new SupervisorClient({ configPath, homeDir, env });
      const clientB = new SupervisorClient({ configPath, homeDir, env });
      await clientA.ensure(workspace);
      const running = clientA.exec("hang", workspace, { onData() {} });
      const rejected = assert.rejects(running, /aborted|closed/i);
      await waitFor(async () => (await clientB.status())?.activeExecs === 1);
      await assert.rejects(clientB.stop(false), /active operations/);
      await clientB.stop(true);
      await rejected;
      assert.equal(fake.records[0].closed, true);
      await clientA.disconnect();
    } finally {
      await supervisor.close();
    }
  });
});

test("the production supervisor entry serves status and exits cleanly on stop", async () => {
  await withTempDir("pi-gondolin-entry-", async (dir) => {
    const homeDir = join(dir, "home");
    await mkdir(homeDir, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, "{}");
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const paths = getRuntimePaths(configPath, env);
    const entry = fileURLToPath(new URL("../src/supervisor.ts", import.meta.url));
    const child = spawn(process.execPath, [entry, "--config", configPath, "--socket", paths.socketPath], {
      env,
      stdio: "ignore",
    });
    const exited = new Promise<number | null>((resolvePromise) => child.once("exit", (code) => resolvePromise(code)));
    try {
      const connection = await waitFor(async () => {
        try {
          return await RpcConnection.connect(paths.socketPath, 200);
        } catch {
          return null;
        }
      }, 5000);
      const status = await connection.request<{ vm: unknown; supervisorPid: number }>("status");
      assert.equal(status.vm, null);
      assert.equal(status.supervisorPid, child.pid);
      const closed = connection.waitForClose();
      await connection.request("stop", { force: false });
      await Promise.race([closed, new Promise((resolvePromise) => setTimeout(resolvePromise, 1000))]);
      assert.equal(await exited, 0);
      assert.equal(existsSync(paths.socketPath), false);
      assert.equal(existsSync(paths.lockPath), false);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
});

test("a stopped supervisor is respawned by the next tool ensure, with a fresh VM", async () => {
  await withTempDir("pi-gondolin-spawn-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const configPath = join(dir, "config.json");
    await writeFile(configPath, "{}");
    const env = {
      ...process.env,
      HOME: homeDir,
      PI_GONDOLIN_SANDBOX_CONFIG: configPath,
      PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
    };
    const fixture = new URL("./fixtures/fake-supervisor.ts", import.meta.url).pathname;
    const clientA = new SupervisorClient({ configPath, homeDir, env, supervisorPath: fixture, spawnWaitMs: 10000 });
    const clientB = new SupervisorClient({ configPath, homeDir, env, supervisorPath: fixture, spawnWaitMs: 10000 });
    try {
      const first = await clientA.ensure(workspace);
      const second = await clientB.ensure(workspace);
      assert.equal(first.vm?.id, "vm-1");
      assert.equal(second.vm?.id, "vm-1");
      assert.equal(first.supervisorPid, second.supervisorPid);
      const file = join(workspace, "shared.txt");
      await clientA.fsWriteFile(file, "from A");
      assert.equal((await clientB.fsReadFile(file)).toString("utf8"), "from A");
      await clientA.stop();
      assert.equal(await clientA.status(), null);
      await clientB.disconnect();
      const third = await clientA.ensure(workspace);
      assert.notEqual(third.supervisorPid, first.supervisorPid);
      await assert.rejects(clientA.fsReadFile(file), /ENOENT/);
    } finally {
      await clientA.stop(true).catch(() => {});
      await clientB.stop(true).catch(() => {});
      await clientA.disconnect().catch(() => {});
      await clientB.disconnect().catch(() => {});
    }
  });
});
