import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SupervisorClient } from "../src/client.ts";

const enabled = process.env.PI_GONDOLIN_INTEGRATION === "1";

test("real Gondolin VM is shared by two clients, uses same-path mounts and restarts after stop", {
  skip: !enabled,
  timeout: 120_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-gondolin-real-"));
  const homeDir = join(dir, "home");
  const workspace = join(homeDir, "src", "project");
  await mkdir(workspace, { recursive: true });
  const configPath = join(dir, "config.json");
  await writeFile(configPath, JSON.stringify({ mounts: ["~/src"], vm: { memory: "512M" } }));
  const env = {
    ...process.env,
    HOME: homeDir,
    PI_GONDOLIN_SANDBOX_CONFIG: configPath,
    PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
  };
  const clientA = new SupervisorClient({ configPath, homeDir, env, spawnWaitMs: 15000 });
  const clientB = new SupervisorClient({ configPath, homeDir, env, spawnWaitMs: 15000 });
  try {
    const [statusA, statusB] = await Promise.all([clientA.ensure(workspace), clientB.ensure(workspace)]);
    assert.equal(statusA.vm?.id, statusB.vm?.id);
    assert.deepEqual(statusA.vm?.mounts, [join(homeDir, "src")]);

    const file = join(workspace, "from-host.txt");
    await clientA.fsWriteFile(file, "hello through the VM");
    assert.equal((await clientB.fsReadFile(file)).toString("utf8"), "hello through the VM");
    const guestOnlyFile = "/tmp/pi-gondolin-guest-marker";
    await clientA.fsWriteFile(guestOnlyFile, "guest-only");

    const chunks: string[] = [];
    const result = await clientA.exec("pwd && cat from-host.txt", workspace, {
      onData: (data) => chunks.push(data.toString()),
    });
    assert.equal(result.exitCode, 0);
    assert.match(chunks.join(""), new RegExp(workspace.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(chunks.join(""), /hello through the VM/);

    await clientA.stop();
    assert.equal(await clientA.status(), null);
    await clientB.disconnect();
    const restarted = await clientA.ensure(workspace);
    assert.notEqual(restarted.supervisorPid, statusA.supervisorPid);
    assert.equal((await clientA.fsReadFile(file)).toString("utf8"), "hello through the VM");
    await assert.rejects(clientA.fsReadFile(guestOnlyFile), /FileNotFound|ENOENT/);
  } finally {
    await clientA.stop(true).catch(() => {});
    await clientB.stop(true).catch(() => {});
    await clientA.disconnect().catch(() => {});
    await clientB.disconnect().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
