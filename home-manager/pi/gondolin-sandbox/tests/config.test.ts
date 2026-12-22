import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ConfigError, defaultConfigPath, parseConfig } from "../src/config.ts";

const homeDir = join(tmpdir(), "pi-gondolin-config-home");

test("defaults are local, network-off, with no explicit mounts", () => {
  const config = parseConfig({}, { homeDir });
  assert.equal(config.version, 1);
  assert.equal(config.network.enabled, false);
  assert.deepEqual(config.mounts, []);
  assert.equal(config.workspace.readonly, false);
  assert.deepEqual(config.workspace.hide, []);
  assert.equal(config.ssh.access.enabled, false);
  assert.equal(config.ssh.egress.enabled, false);
  assert.equal(config.remote.enabled, false);
  assert.equal(config.ingress.enabled, false);
  assert.equal(config.vm.memory, "1G");
  assert.equal(config.vm.cpus, 2);
  assert.equal(config.vm.vmm, "auto");
});

test("mount paths expand ~ to the home directory and keep one absolute path", () => {
  const config = parseConfig({
    mounts: [
      "~/src",
      { path: "~/work", readonly: true, hide: [".env"], hideWriteMode: "tmpfs" },
    ],
  }, { homeDir });
  assert.deepEqual(config.mounts, [
    { path: join(homeDir, "src"), readonly: false, hide: [], hideWriteMode: "deny" },
    { path: join(homeDir, "work"), readonly: true, hide: [".env"], hideWriteMode: "tmpfs" },
  ]);
});

test("invalid mount paths are rejected", () => {
  assert.throws(() => parseConfig({ mounts: ["relative/path"] }, { homeDir }), ConfigError);
  assert.throws(() => parseConfig({ mounts: ["~root/src"] }, { homeDir }), ConfigError);
  assert.throws(() => parseConfig({ mounts: ["/"] }, { homeDir }), ConfigError);
  assert.throws(() => parseConfig({ mounts: ["/etc/gondolin/x"] }, { homeDir }), ConfigError);
  assert.throws(() => parseConfig({ mounts: ["~/src", "~/src"] }, { homeDir }), /duplicate mount path/);
});

test("unknown settings and bad types fail the config boundary", () => {
  assert.throws(() => parseConfig({ unknown: true }, { homeDir }), /unknown setting/);
  assert.throws(() => parseConfig({ version: 2 }, { homeDir }), /unsupported version/);
  assert.throws(() => parseConfig({ vm: { cpus: 0 } }, { homeDir }), /expected an integer/);
  assert.throws(() => parseConfig({ vm: { debug: ["bogus"] } }, { homeDir }), /unknown debug flag/);
  assert.throws(() => parseConfig({ network: { http: { policyFile: "relative.js" } } }, { homeDir }), /absolute path/);
});

test("network, secrets, ssh and remote constraints are validated", () => {
  const config = parseConfig({
    network: {
      enabled: true,
      http: {
        allowedHosts: ["api.github.com"],
        policyFile: "~/policy.js",
      },
      secrets: {
        GITHUB_TOKEN: { fromEnv: "MY_GH_TOKEN", hosts: ["api.github.com"] },
      },
    },
    ssh: {
      egress: {
        enabled: true,
        allowedHosts: ["github.com"],
        knownHostsFile: "~/.ssh/known_hosts",
        credentials: {
          "github.com": { username: "git", privateKeyFile: "~/.ssh/id_ed25519" },
        },
        execPolicy: { mode: "git", repositories: ["org/repo.git"], allowPush: false },
      },
    },
    remote: { enabled: true, command: ["ssh", "build-box", "gondolind"] },
  }, { homeDir });
  assert.equal(config.network.http.policyFile, join(homeDir, "policy.js"));
  assert.deepEqual(config.network.secrets.GITHUB_TOKEN, {
    fromEnv: "MY_GH_TOKEN",
    hosts: ["api.github.com"],
    placeholder: null,
  });
  assert.equal(config.ssh.egress.knownHostsFile, join(homeDir, ".ssh/known_hosts"));
  assert.equal(config.ssh.egress.credentials["github.com"].privateKeyFile, join(homeDir, ".ssh/id_ed25519"));
  assert.equal(config.remote.enabled, true);

  assert.throws(
    () => parseConfig({ ssh: { egress: { enabled: true, allowedHosts: ["github.com"] } } }, { homeDir }),
    /requires config.network.enabled/,
  );
  assert.throws(
    () => parseConfig({
      remote: { enabled: true, command: ["ssh", "box", "gondolind"] },
      network: { enabled: true },
      ssh: { egress: { enabled: true, allowedHosts: ["github.com"], agentEnv: "SSH_AUTH_SOCK" } },
    }, { homeDir }),
    /not supported with a remote daemon/,
  );
  assert.throws(
    () => parseConfig({ remote: { enabled: true } }, { homeDir }),
    /remote command is required/,
  );
  assert.throws(
    () => parseConfig({
      environment: { set: { TOKEN: "plain" } },
      network: { enabled: true, secrets: { TOKEN: { hosts: ["api.example.com"] } } },
    }, { homeDir }),
    /conflicts with environment.set/,
  );
  assert.throws(
    () => parseConfig({
      network: { enabled: true, dns: { mode: "trusted" }, tcp: { hosts: { "pg.internal": "127.0.0.1:5432" } } },
    }, { homeDir }),
    /require synthetic DNS/,
  );
});

test("defaultConfigPath honours the config override and XDG_CONFIG_HOME", () => {
  const xdg = join(tmpdir(), "pi-gondolin-xdg");
  assert.equal(defaultConfigPath({ XDG_CONFIG_HOME: xdg }, homeDir), join(xdg, "pi", "gondolin-sandbox.json"));
  assert.equal(
    defaultConfigPath({ PI_GONDOLIN_SANDBOX_CONFIG: "~/custom.json" }, homeDir),
    join(homeDir, "custom.json"),
  );
});
