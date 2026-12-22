import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { networkInterfaces } from "node:os";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import {
  getNativeBinaryPath,
  nativeDaemonCommand,
} from "@earendil-works/gondolin";
import { SupervisorClient } from "../src/client.ts";

const execFileAsync = promisify(execFile);
const enabled = process.env.PI_GONDOLIN_INTEGRATION === "1";

async function run(client: SupervisorClient, command: string, cwd: string): Promise<{ exitCode: number; output: string }> {
  let output = "";
  const result = await client.exec(command, cwd, {
    onData: (data) => {
      output += data.toString("utf8");
    },
  });
  return { exitCode: result.exitCode ?? -1, output };
}

async function withConfigVm<T>(
  configOrFactory: unknown | ((dir: string) => unknown | Promise<unknown>),
  hostEnv: Record<string, string>,
  fn: (context: { dir: string; homeDir: string; workspace: string; client: SupervisorClient }) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "pi-gondolin-config-integration-"));
  const homeDir = join(dir, "home");
  const workspace = join(homeDir, "project");
  await mkdir(workspace, { recursive: true });
  const configPath = join(dir, "config.json");
  const config = typeof configOrFactory === "function" ? await configOrFactory(dir) : configOrFactory;
  await writeFile(configPath, JSON.stringify(config));
  const env = {
    ...process.env,
    ...hostEnv,
    HOME: homeDir,
    PI_GONDOLIN_SANDBOX_CONFIG: configPath,
    PI_GONDOLIN_SANDBOX_RUNTIME_DIR: join(dir, "run"),
  };
  const client = new SupervisorClient({ configPath, homeDir, env, spawnWaitMs: 15000 });
  try {
    return await fn({ dir, homeDir, workspace, client });
  } finally {
    await client.stop(true).catch(() => {});
    await client.disconnect().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

test("real VM applies same-path mounts, hide, readonly, environment and network-disabled config", {
  skip: !enabled,
  timeout: 120_000,
}, async () => {
  await withConfigVm({
    mounts: [
      { path: "~/shared", hide: [".env"] },
      { path: "~/readonly", readonly: true },
    ],
    environment: {
      pass: ["PI_GONDOLIN_PASS_TEST"],
      set: { PI_GONDOLIN_SET_TEST: "set-value" },
    },
  }, {
    PI_GONDOLIN_PASS_TEST: "pass-value",
    PI_GONDOLIN_HOST_SECRET: "must-not-leak",
  }, async ({ homeDir, workspace, client }) => {
    const shared = join(homeDir, "shared");
    const readonly = join(homeDir, "readonly");
    await mkdir(shared, { recursive: true });
    await mkdir(readonly, { recursive: true });
    await writeFile(join(shared, "visible.txt"), "visible-data");
    await writeFile(join(shared, ".env"), "HOST_SECRET");
    await writeFile(join(readonly, "read.txt"), "readonly-data");

    const status = await client.ensure(workspace);
    assert.deepEqual(status.vm?.mounts, [shared, readonly, workspace]);

    const env = await run(
      client,
      "printf '%s|%s|%s|%s' \"$PI_GONDOLIN_SET_TEST\" \"$PI_GONDOLIN_PASS_TEST\" \"${PI_GONDOLIN_HOST_SECRET-unset}\" \"$HOME\"",
      workspace,
    );
    assert.equal(env.exitCode, 0);
    assert.equal(env.output, `set-value|pass-value|unset|${homeDir}`);

    const visible = await run(client, `cat '${shared}/visible.txt'`, workspace);
    assert.equal(visible.exitCode, 0);
    assert.equal(visible.output, "visible-data");

    const hidden = await run(client, `cat '${shared}/.env'`, workspace);
    assert.notEqual(hidden.exitCode, 0);
    assert.doesNotMatch(hidden.output, /HOST_SECRET/);
    const listed = await run(client, `ls -A '${shared}'`, workspace);
    assert.match(listed.output, /visible\.txt/);
    assert.doesNotMatch(listed.output, /\.env/);

    const readOnlyRead = await run(client, `cat '${readonly}/read.txt'`, workspace);
    assert.equal(readOnlyRead.exitCode, 0);
    assert.equal(readOnlyRead.output, "readonly-data");
    const readOnlyWrite = await run(client, `echo nope > '${readonly}/write.txt'`, workspace);
    assert.notEqual(readOnlyWrite.exitCode, 0);
    await assert.rejects(access(join(readonly, "write.txt")));

    const network = await run(client, "test ! -e /sys/class/net/eth0 && echo no-eth0", workspace);
    assert.equal(network.exitCode, 0);
    assert.equal(network.output.trim(), "no-eth0");
  });
});

test("real VM applies HTTP policy, secrets, TCP mapping and ingress config", {
  skip: !enabled,
  timeout: 120_000,
}, async () => {
  const httpRequests: Array<{ url: string; authorization: string | undefined }> = [];
  const hostIp = Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find((entry) => entry.family === "IPv4" && !entry.internal)?.address;
  assert.ok(hostIp, "a non-loopback IPv4 address is required for the HTTP mediation test");
  const httpServer = createHttpServer((request, response) => {
    httpRequests.push({ url: request.url ?? "", authorization: request.headers.authorization });
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(`ok:${request.url}`);
  });
  await new Promise<void>((resolvePromise) => httpServer.listen(0, hostIp, resolvePromise));
  const httpPort = (httpServer.address() as { port: number }).port;

  const tcpServer = createTcpServer((socket) => {
    socket.on("data", (data) => socket.write(`pong:${data.toString()}`));
  });
  await new Promise<void>((resolvePromise) => tcpServer.listen(0, "127.0.0.1", resolvePromise));
  const tcpPort = (tcpServer.address() as { port: number }).port;

  try {
    await withConfigVm(async (dir) => {
      const policyFile = join(dir, "policy.js");
      await writeFile(
        policyFile,
        [
          "function onRequest(request) {",
          "  if (new URL(request.url).pathname === '/blocked') {",
          "    return new Response('blocked by test policy', { status: 403 });",
          "  }",
          "}",
          "",
        ].join("\n"),
      );
      return {
        network: {
          enabled: true,
          http: {
            allowedHosts: [hostIp],
            allowedInternalHosts: [hostIp],
            blockInternalRanges: true,
            allowWebSockets: false,
            policyFile,
          },
          dns: { mode: "synthetic", syntheticHostMapping: "per-host" },
          tcp: { hosts: { "mapped.internal": `127.0.0.1:${tcpPort}` } },
          secrets: {
            TEST_TOKEN: { fromEnv: "PI_GONDOLIN_TEST_TOKEN", hosts: [hostIp] },
          },
        },
        ingress: {
          enabled: true,
          listenHost: "127.0.0.1",
          listenPort: 0,
          allowWebSockets: false,
          routes: [{ prefix: "/", port: 18000, stripPrefix: true }],
        },
      };
    }, {
      PI_GONDOLIN_TEST_TOKEN: "real-secret-token",
    }, async ({ workspace, client }) => {
      const status = await client.ensure(workspace);
      assert.equal(status.vm?.remote, false);
      assert.ok(status.vm?.ingress?.url);

      const marker = await run(client, "printf '%s' \"$GONDOLIN_SECRET\"", workspace);
      const placeholder = await run(client, "printf '%s' \"$TEST_TOKEN\"", workspace);
      assert.notEqual(placeholder.output, "real-secret-token");
      assert.equal(placeholder.output, `${marker.output}.test_token`);

      const allowed = await run(
        client,
        `curl -sS -m 10 -H "Authorization: Bearer $TEST_TOKEN" http://${hostIp}:${httpPort}/ok`,
        workspace,
      );
      assert.equal(allowed.exitCode, 0, allowed.output);
      assert.equal(allowed.output, "ok:/ok");
      const seen = httpRequests.find((entry) => entry.url === "/ok");
      assert.equal(seen?.authorization, "Bearer real-secret-token");

      const deniedHost = await run(
        client,
        "curl -sS -m 10 -o /dev/null -w '%{http_code}' http://203.0.113.1/",
        workspace,
      );
      assert.equal(deniedHost.exitCode, 0, deniedHost.output);
      assert.equal(deniedHost.output, "403");

      const beforeBlocked = httpRequests.length;
      const blocked = await run(
        client,
        `curl -sS -m 10 -o /dev/null -w '%{http_code}' http://${hostIp}:${httpPort}/blocked`,
        workspace,
      );
      assert.equal(blocked.exitCode, 0, blocked.output);
      assert.equal(blocked.output, "403");
      assert.equal(httpRequests.length, beforeBlocked);

      const tcp = await run(
        client,
        "python3 -c 'import socket; s=socket.create_connection((\"mapped.internal\", 12345), 10); s.sendall(b\"ping\"); print(s.recv(100).decode())'",
        workspace,
      );
      assert.equal(tcp.exitCode, 0, tcp.output);
      assert.equal(tcp.output.trim(), "pong:ping");

      const guestServerScript = join(workspace, "guest_http.py");
      await writeFile(
        guestServerScript,
        [
          "import socket",
          "server = socket.socket()",
          "server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)",
          "server.bind(('127.0.0.1', 18000))",
          "server.listen(16)",
          "while True:",
          "    conn, _ = server.accept()",
          "    try:",
          "        conn.recv(4096)",
          "        conn.sendall(b'HTTP/1.1 200 OK\\r\\nContent-Length: 10\\r\\nConnection: close\\r\\n\\r\\ningress-ok')",
          "    finally:",
          "        conn.close()",
          "",
        ].join("\n"),
      );
      const abort = new AbortController();
      const guestServer = client.exec(`python3 -u '${guestServerScript}'`, workspace, {
        onData() {},
        signal: abort.signal,
      }).catch(() => undefined);
      try {
        let body = "";
        for (let attempt = 0; attempt < 20; attempt++) {
          try {
            const response = await fetch(status.vm!.ingress!.url);
            if (response.ok) {
              body = await response.text();
              break;
            }
          } catch {
            // Wait for the guest HTTP server to start.
          }
          await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
        }
        assert.equal(body, "ingress-ok");
      } finally {
        abort.abort();
        await guestServer;
      }
    });
  } finally {
    await new Promise<void>((resolvePromise) => httpServer.close(() => resolvePromise()));
    await new Promise<void>((resolvePromise) => tcpServer.close(() => resolvePromise()));
  }
});

test("real VM enables host SSH access from config", {
  skip: !enabled,
  timeout: 120_000,
}, async () => {
  await withConfigVm({
    ssh: {
      access: {
        enabled: true,
        user: "root",
        listenHost: "127.0.0.1",
        listenPort: 0,
      },
    },
  }, {}, async ({ workspace, client }) => {
    await writeFile(join(workspace, "ssh-mount.txt"), "mounted-over-ssh");
    const status = await client.ensure(workspace);
    const access = status.vm?.sshAccess;
    assert.ok(access?.command);
    const { stdout } = await execFileAsync(
      "/bin/sh",
      ["-c", `${access.command} 'cat ${workspace}/ssh-mount.txt'`],
      { timeout: 15_000 },
    );
    assert.equal(stdout, "mounted-over-ssh");
  });
});

test("real VM runs through a remote daemon command with controller-side same-path mounts", {
  skip: !enabled,
  timeout: 120_000,
}, async (t) => {
  const target = {
    platform: (process.platform === "darwin" ? "darwin" : "linux") as "darwin" | "linux",
    arch: (process.arch === "arm64" ? "arm64" : "x64") as "arm64" | "x64",
  };
  const binary = getNativeBinaryPath(target);
  if (!binary) {
    t.skip("native gondolin binary is not installed for this platform");
    return;
  }
  await withConfigVm({
    vm: { memory: "512M" },
    remote: {
      enabled: true,
      command: nativeDaemonCommand(binary.path),
    },
  }, {}, async ({ workspace, client }) => {
    const status = await client.ensure(workspace);
    assert.equal(status.vm?.remote, true);
    assert.deepEqual(status.vm?.mounts, [workspace]);

    const file = join(workspace, "remote.txt");
    await client.fsWriteFile(file, "remote-write");
    assert.equal((await client.fsReadFile(file)).toString("utf8"), "remote-write");
    const result = await run(client, "pwd && cat remote.txt", workspace);
    assert.equal(result.exitCode, 0, result.output);
    assert.match(result.output, /remote-write/);
    assert.match(result.output, new RegExp(workspace.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
});
