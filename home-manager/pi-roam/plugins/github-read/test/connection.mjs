// Runs on a separate Pi test host. No real secrets, network or running Pi needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BACKGROUND_CONTEXT as context,
  defineFacet,
} from "@earendil-works/pi-roam/v1";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { ids, kindServer, Place } from "@earendil-works/pi-roam/v1/testing";
import server from "../server.ts";
import { Connection } from "../contract.ts";

test("owner saves a connection; agents may only read through it until disconnected", async (t) => {
  assert.equal(Connection.name, "uesyn.github.connection");
  const values = new Map();
  let seq = 0;
  const unsupported = async () => {
    throw Error("unexpected vault call");
  };
  const stub = defineFacet((host) =>
    host.serve(Secrets, () => ({
      put: async (args) => {
        const token = `ref-${++seq}`;
        values.set(token, args.value.slice());
        return token;
      },
      get: async ({ token }) => values.get(token).slice(),
      remove: async ({ token }) => {
        values.delete(token);
        return null;
      },
      replace: unsupported,
      keepOnly: unsupported,
      seal: unsupported,
      unseal: unsupported,
      unstageRecoveryKey: unsupported,
      stageRecoveryKey: unsupported,
    })),
  );
  const k = await kindServer(
    { name: "uesyn.github", root: process.cwd(), server },
    Connection,
    context,
    [{ name: "pi.secrets", facet: stub }],
  );
  try {
    const p = await k.person("Test Owner");
    await k.things.setOwner({ person: p.person, owner: true }, context);
    const thing = await k.thingIn(k.pi);
    // Global -> project -> session, with the connection inherited from Global.
    const project = await k.workspace("project");
    const session = await k.things.makeWorkspace(
      {
        kind: Place.name,
        workspace: project,
        name: "sample",
        input: {},
        by: { kind: "plugin", plugin: ids.plugin("test.maker") },
      },
      context,
    );
    await k.role(session, session, { kind: "agent", session }, "editor");
    await k.holding(p, k.pi, thing, async (ref, ctx) => {
      await ref.configure(
        {
          configuration: {
            origin: "https://ghes.example",
            repositories: "me/test",
          },
          credential: "mock-test-only",
        },
        ctx,
      );
    });
    const w = { kind: "worker", session };
    assert.deepEqual(await k.granted(w, session, thing), [
      "fetchActions",
      "fetchExtra",
      "fetchRepo",
      "use",
    ]);
    const mock = t.mock.method(globalThis, "fetch", async (url, init) =>
      Response.json({
        url,
        auth: init.headers.Authorization === "Bearer mock-test-only",
      }),
    );
    const read = (repo) =>
      k.holding(w, session, thing, async (ref, ctx) =>
        JSON.parse(
          await ref.fetchRepo({ kind: "repository", owner: "me", repo }, ctx),
        ),
      );
    const saveBlank = (origin) =>
      k.holding(p, k.pi, thing, async (ref, ctx) =>
        ref.saveSettings({ origin }, ctx),
      );
    const hasPat = () =>
      k.holding(p, k.pi, thing, async (ref) => ref.hasPat.value);
    assert.equal(await hasPat(), true);
    await saveBlank("https://ghes.example");
    assert.equal(seq, 1);
    await assert.rejects(saveBlank("https://github.com"));
    await assert.rejects(saveBlank("https://other.example"));
    assert.deepEqual(await read("test"), {
      url: "https://ghes.example/api/v3/repos/me/test",
      auth: true,
    });
    const agent = { kind: "agent", session };
    await k.role(k.pi, thing, agent, "none");
    await assert.rejects(read("test"));
    assert.equal(mock.mock.callCount(), 1);
    await k.role(k.pi, thing, agent, undefined);
    const jobs = () =>
      k.holding(w, session, thing, async (ref, ctx) =>
        JSON.parse(
          await ref.fetchActions(
            { action: "jobs", owner: "me", repo: "test", runId: 42 },
            ctx,
          ),
        ),
      );
    assert.deepEqual(await jobs(), {
      url: "https://ghes.example/api/v3/repos/me/test/actions/runs/42/jobs?page=1&per_page=10",
      auth: true,
    });
    const toggle = (tool, on) =>
      k.holding(p, k.pi, thing, async (ref, ctx) =>
        ref.switchTool({ tool, on }, ctx),
      );
    const branches = () =>
      k.holding(w, session, thing, async (ref, ctx) =>
        JSON.parse(
          await ref.fetchExtra(
            { op: "branches", owner: "me", repo: "test" },
            ctx,
          ),
        ),
      );
    const logs = () =>
      k.holding(w, session, thing, async (ref, ctx) =>
        ref.fetchExtra(
          { op: "job_logs", owner: "me", repo: "test", jobId: 45 },
          ctx,
        ),
      );
    await assert.rejects(logs(), /disabled/);
    assert.deepEqual(await toggle("branches", false), ["job_logs", "branches"]);
    await assert.rejects(branches(), /disabled/);
    await toggle("branches", true);
    assert.equal(
      (await branches()).url,
      "https://ghes.example/api/v3/repos/me/test/branches?page=1&per_page=10",
    );
    await toggle("jobs", false);
    await assert.rejects(jobs(), /disabled/);
    await toggle("jobs", true);
    await toggle("repository", false);
    await assert.rejects(read("test"), /disabled/);
    await toggle("repository", true);
    await assert.rejects(read("other"));
    await k.holding(p, k.pi, thing, async (ref, ctx) => {
      await ref.configure(
        {
          configuration: { origin: "https://ghes.example", repositories: "" },
          credential: "mock-test-only",
        },
        ctx,
      );
    });
    assert.deepEqual(await read("other"), {
      url: "https://ghes.example/api/v3/repos/me/other",
      auth: true,
    });
    await k.holding(p, k.pi, thing, async (ref, ctx) => ref.disconnect(ctx));
    assert.equal(values.size, 0);
    await assert.rejects(read("test"));
    await assert.rejects(jobs());
    assert.equal(mock.mock.callCount(), 4);
    await assert.rejects(saveBlank("https://ghes.example"));
    await toggle("jobs", false);
    await saveBlank("https://github.com");
    assert.equal(await hasPat(), false);
    await assert.rejects(jobs(), /disabled/);
    assert.deepEqual(await read("test"), {
      url: "https://api.github.com/repos/me/test",
      auth: false,
    });
    assert.equal(
      mock.mock.calls[4].arguments[1].headers.Authorization,
      undefined,
    );
    assert.equal(values.size, 0);
    await k.holding(p, k.pi, thing, async (ref, ctx) =>
      ref.configure(
        {
          configuration: { origin: "https://github.com", repositories: "" },
          credential: "mock-test-only",
        },
        ctx,
      ),
    );
    await saveBlank("https://github.com");
    assert.equal(await hasPat(), true);
    assert.equal(seq, 3);
    assert.equal((await read("test")).auth, true);
    await assert.rejects(jobs(), /disabled/);
  } finally {
    await k.close();
  }
});
