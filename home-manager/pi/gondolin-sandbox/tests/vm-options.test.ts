import assert from "node:assert/strict";
import { test } from "node:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseConfig } from "../src/config.ts";
import { resolveMountsForStart } from "../src/mounts.ts";
import { buildVmOptions } from "../src/vm-options.ts";

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("default config produces a local, network-disabled VM with same-path mounts", async () => {
  await withTempDir("pi-gondolin-vm-options-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const config = parseConfig({
      mounts: ["~/shared"],
      environment: { pass: ["TERM", "MISSING"], set: { CI: "1" } },
    }, { homeDir });
    await mkdir(join(homeDir, "shared"), { recursive: true });
    const mounts = resolveMountsForStart(config, workspace);
    const options = buildVmOptions(config, mounts, {
      hostEnv: { TERM: "xterm", SECRET_TOKEN: "real-secret" },
      homeDir,
    });
    assert.equal(options.sandbox?.netEnabled, false);
    assert.equal(options.httpHooks, undefined);
    assert.equal(options.dns, undefined);
    assert.equal(options.tcp, undefined);
    assert.equal(options.ssh, undefined);
    assert.deepEqual(Object.keys(options.vfs?.mounts ?? {}), [join(homeDir, "shared"), workspace]);
    assert.equal(options.env?.HOME, homeDir);
    assert.equal(options.env?.CI, "1");
    assert.equal(options.env?.TERM, "xterm");
    assert.equal("MISSING" in (options.env ?? {}), false);
    assert.equal("SECRET_TOKEN" in (options.env ?? {}), false);
  });
});

test("network policy, secrets, dns and tcp are mapped to Gondolin options", async () => {
  await withTempDir("pi-gondolin-vm-network-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const config = parseConfig({
      network: {
        enabled: true,
        http: {
          allowedHosts: ["api.github.com"],
          allowedInternalHosts: ["localhost"],
          blockInternalRanges: true,
          allowWebSockets: false,
          maxHttpBodyBytes: 1024,
          replaceSecretsInQuery: true,
          secretPlaceholderMode: "unique",
        },
        dns: { mode: "synthetic", syntheticHostMapping: "per-host" },
        tcp: { hosts: { "pg.internal": "127.0.0.1:5432" } },
        secrets: {
          GITHUB_TOKEN: { fromEnv: "HOST_TOKEN", hosts: ["api.github.com"] },
        },
      },
    }, { homeDir });
    const mounts = resolveMountsForStart(config, workspace);
    const options = buildVmOptions(config, mounts, {
      hostEnv: { HOST_TOKEN: "super-secret-value" },
      homeDir,
    });
    assert.equal(options.sandbox?.netEnabled, true);
    assert.equal(options.allowWebSockets, false);
    assert.equal(options.maxHttpBodyBytes, 1024);
    assert.deepEqual(options.dns, { mode: "synthetic", syntheticHostMapping: "per-host" });
    assert.deepEqual(options.tcp, { hosts: { "pg.internal": "127.0.0.1:5432" } });
    assert.ok(options.httpHooks);
    const guestToken = options.env?.GITHUB_TOKEN;
    assert.equal(typeof guestToken, "string");
    assert.notEqual(guestToken, "super-secret-value");
    assert.match(String(guestToken), /^GONDOLIN_SECRET_/);
    assert.equal(options.env?.GONDOLIN_SECRET, undefined);
  });
});

test("missing secret value or credential file fails before VM creation", async () => {
  await withTempDir("pi-gondolin-vm-errors-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const config = parseConfig({
      network: { enabled: true, secrets: { TOKEN: { hosts: ["api.example.com"] } } },
    }, { homeDir });
    assert.throws(
      () => buildVmOptions(config, resolveMountsForStart(config, workspace), { hostEnv: {}, homeDir }),
      /needs host environment variable TOKEN/,
    );

    const sshConfig = parseConfig({
      network: { enabled: true },
      ssh: {
        egress: {
          enabled: true,
          allowedHosts: ["github.com"],
          credentials: { "github.com": { privateKeyFile: "~/missing-key" } },
        },
      },
    }, { homeDir });
    assert.throws(
      () => buildVmOptions(sshConfig, resolveMountsForStart(sshConfig, workspace), { hostEnv: {}, homeDir }),
      /cannot read ssh private key/,
    );
  });
});

test("ssh egress policy maps credentials and git restrictions", async () => {
  await withTempDir("pi-gondolin-vm-ssh-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const keyFile = join(homeDir, "id_test");
    await writeFile(keyFile, "PRIVATE KEY");
    await chmod(keyFile, 0o600);
    const config = parseConfig({
      network: { enabled: true },
      ssh: {
        egress: {
          enabled: true,
          allowedHosts: ["github.com"],
          credentials: { "github.com": { username: "git", privateKeyFile: "~/id_test", passphraseEnv: "KEY_PASS" } },
          execPolicy: { mode: "git", repositories: ["org/repo.git"], allowPush: false },
        },
      },
    }, { homeDir });
    const options = buildVmOptions(config, resolveMountsForStart(config, workspace), {
      hostEnv: { KEY_PASS: "passphrase" },
      homeDir,
    });
    assert.deepEqual(options.ssh?.allowedHosts, ["github.com"]);
    assert.equal(options.ssh?.credentials?.["github.com"]?.privateKey, "PRIVATE KEY");
    assert.equal(options.ssh?.credentials?.["github.com"]?.passphrase, "passphrase");
    const policy = options.ssh?.execPolicy;
    assert.ok(policy);
    const base = { hostname: "github.com", port: 22, guestUsername: "git", src: { ip: "192.0.2.1", port: 1 } };
    assert.deepEqual(await policy({ ...base, command: "git-upload-pack 'org/repo.git'" }), { allow: true });
    assert.equal((await policy({ ...base, command: "git-receive-pack 'org/repo.git'" })).allow, false);
    assert.equal((await policy({ ...base, command: "git-upload-pack 'other/repo.git'" })).allow, false);
    assert.equal((await policy({ ...base, command: "sh -c id" })).allow, false);
  });
});

test("remote mode uses native command and image and omits local sandbox imagePath", async () => {
  await withTempDir("pi-gondolin-vm-remote-", async (dir) => {
    const homeDir = join(dir, "home");
    const workspace = join(homeDir, "project");
    await mkdir(workspace, { recursive: true });
    const config = parseConfig({
      vm: { image: "alpine-base:latest", vmm: "krun" },
      remote: { enabled: true, command: ["ssh", "build-box", "gondolind"] },
    }, { homeDir });
    const options = buildVmOptions(config, resolveMountsForStart(config, workspace), { hostEnv: {}, homeDir });
    assert.deepEqual(options.native, { remote: true, command: ["ssh", "build-box", "gondolind"], image: "alpine-base:latest" });
    assert.equal(options.sandbox?.imagePath, undefined);
    assert.equal(options.sandbox?.vmm, "krun");
  });
});
