import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import {
  cpSync,
  readFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Defaults, DefaultsV1, DefaultsV2 } from "../defaults.ts";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  BROWSER_SKIP,
  Browser,
  testServer,
  DESKTOP,
  TEST_MODEL_PROVIDER,
  openPage,
  owner,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { openMethods, setMethod } from "./fixtures/settings.mjs";

// Only edit copies in the test's temporary roots. Never apply against the installed Pi.
function stage(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const file of readdirSync(from)) {
    if (/\.(tsx?|css)$/.test(file) || ["plugin.json", "package.json", "README.md"].includes(file))
      copyFileSync(resolve(from, file), resolve(to, file));
  }
}

const baseline = process.env.STUDIO_UPGRADE_FROM;
test(
  "Studio: upgrade an active v1 store and persist current settings",
  {
    skip: BROWSER_SKIP || !baseline,
    timeout: 150000,
  },
  async (t) => {
    const root = mkdtempSync(resolve(tmpdir(), "studio-upgrade-"));
    let page;
    t.after(async () => {
      try {
        await page?.close(ctx);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    const studio = resolve(root, "studio");
    stage(baseline, studio);
    page = await openPage(
      {
        plugins: [studio, TEST_MODEL_PROVIDER],
        viewport: DESKTOP,
        as: owner,
        ownServer: "Changes pi.json",
      },
      ctx,
    );
    const { server, browser: b } = page;
    const db = await thingsStore(server.host, ctx);
    const provider = await testModelProvider(
      server,
      { workspace: db.pi, by: page.as, script: ["Ready"] },
      ctx,
    );
    const by = { kind: "person", person: page.as.person };
    const project = await db.makeWorkspace(
      {
        workspace: db.pi,
        kind: Project.name,
        name: "Upgrade",
        input: { folder: server.home, model: { provider, model: "faux-1", thinking: "off" } },
        by,
      },
      ctx,
    );
    const session = await db.makeWorkspace(
      { workspace: project, kind: SessionWorkspace.name, name: "Existing session", input: {}, by },
      ctx,
    );
    writeFileSync(
      resolve(server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "local.studio.defaults": { value: { sidebar: { width: 313 }, sessions: { showBranches: false } } },
        },
      }),
      { mode: 0o600 },
    );
    const url = `/w/${db.pi}/${project}/${session}?app=local.studio.app`;
    const picker = `[data-studio-method="${project}"]`;
    const deletion = '[data-studio-default="delete"]';
    async function check(upgraded) {
      await b.wait(
        `document.querySelector('[data-studio-sidebar] [role="separator"][aria-orientation="vertical"]')?.getAttribute('aria-valuenow') === '313'`,
      );
      await b.wait(
        `document.querySelector('[data-studio-session="${session}"]')?.textContent.includes('Existing session')`,
      );
      await b.wait(
        `(document.querySelector('[data-studio-branches]')?.checked === false || !!document.querySelector('[data-studio-show-branches="false"]'))`,
      );
      await b.wait(`!!document.querySelector('[data-studio-global-settings]') === ${upgraded}`);
      assert.deepEqual(server.pageErrors, []);
    }
    async function upgrade() {
      stage(resolve(import.meta.dirname, ".."), studio);
      const { record } = await server.apply(ctx);
      assert.equal(record.stopped, null);
      for (const step of record.steps) {
        assert.deepEqual(step.unreported ?? [], []);
        for (const host of step.hosts) {
          if (host.kind === "failed") assert.fail(host.lines.join("\n"));
          if (host.kind === "reloaded") assert.deepEqual(host.failed, []);
        }
      }
      await check(true);
      t.diagnostic(
        `upgrade: ${record.steps.map((s) => s.name).join(", ")}, existing session and preferences retained`,
      );
    }
    await page.open(url);
    await check(false);
    await upgrade();
    const { thing } = (await db.placesIn(db.pi, ctx)).find((row) => row.kind === DefaultsV1.name);
    const legacy = await server.client(page.as, ctx);
    // Persist a method without depending on any particular provider being installed.
    await legacy.root(async (context) => {
      const defaults = await context.get(Defaults.contract, { workspace: db.pi, thing });
      await defaults.setMethods({ deleteAction: "missing.delete" }, context);
    }, ctx);
    await openMethods(b, db);
    await b.wait(`document.querySelector('${deletion}')?.value === 'missing.delete'`);
    // An older client still sees exactly its v1 schema, even after a v2 write.
    const preferences = await legacy.root(
      async (context) =>
        (await context.get(DefaultsV1.contract, { workspace: db.pi, thing })).preferences.value,
      ctx,
    );
    assert.deepEqual(preferences, { sidebar: { width: 313 }, sessions: { showBranches: false } });
    await page.open(url);
    // Wait for the saved sidebar policy to position the project gear.
    await check(true);
    await openMethods(b, db, project);
    await b.wait(`document.querySelector('${picker}')?.value === ':inherit'`);
    await setMethod(b, picker, "");
    await page.open(url);
    await check(true);
    await openMethods(b, db, project);
    await b.wait(`document.querySelector('${picker}')?.value === ''`);
    await page.open(url);
    await openMethods(b, db);
    await b.wait(`document.querySelector('${deletion}')?.value === 'missing.delete'`);
    assert.deepEqual(server.pageErrors, []);
    assert.deepEqual(server.errors, []);
  },
);

async function signIn(b, server) {
  const { person, name } = await owner(server, ctx);
  const issued = await server.host.root(
    async (context) =>
      (await context.get(SignIns, {})).issue(
        { person, name, provider: "test", subject: person, label: "migration test", kind: "browser" },
        context,
      ),
    ctx,
  );
  const origin = `http://127.0.0.1:${server.port}`;
  await b.open(origin + "/_pi-roam/signed-in");
  await b.evaluate(
    `localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)},${JSON.stringify(issued.token)})`,
  );
  return origin;
}

test(
  "Studio migration failure: keep working, repair forward and restore a stopped v1 backup",
  { skip: BROWSER_SKIP || !baseline, timeout: 180000 },
  async (t) => {
    const root = mkdtempSync(resolve(tmpdir(), "studio-failure-"));
    const studio = resolve(root, "studio");
    const backup = resolve(root, "backup");
    const plugins = [studio, TEST_MODEL_PROVIDER];
    stage(baseline, studio);
    let server;
    const b = await Browser.start();
    t.after(async () => {
      try {
        await b.close();
      } finally {
        try {
          await server?.close(ctx);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    });
    await b.size(DESKTOP);
    server = await testServer({ plugins }, ctx);
    let origin = await signIn(b, server);
    const db = await thingsStore(server.host, ctx);
    const by = { kind: "person", ...(await owner(server, ctx)) };
    const provider = await testModelProvider(
      server,
      { workspace: db.pi, by, script: ["Still responding."] },
      ctx,
    );
    const project = await db.makeWorkspace(
      {
        workspace: db.pi,
        kind: Project.name,
        name: "Recovery",
        input: { folder: server.home, model: { provider, model: "faux-1", thinking: "off" } },
        by: { kind: "person", person: by.person },
      },
      ctx,
    );
    const session = await db.makeWorkspace(
      {
        workspace: project,
        kind: SessionWorkspace.name,
        name: "Persistent session",
        input: {},
        by: { kind: "person", person: by.person },
      },
      ctx,
    );
    await db.setDefaultApp({ app: "local.studio.app" }, ctx);
    const path = `/w/${db.pi}/${project}/${session}`;
    const filename = resolve(server.dataDir, "pi.json");
    writeFileSync(
      filename,
      JSON.stringify({
        kinds: {
          "local.studio.defaults": { value: { sidebar: { width: 317 }, sessions: { showBranches: false } } },
        },
      }),
      { mode: 0o600 },
    );
    const saved = `document.querySelector('[data-studio-sidebar] [aria-valuenow="317"]') && (document.querySelector('[data-studio-branches]')?.checked === false || !!document.querySelector('[data-studio-show-branches="false"]')) && document.querySelector('[data-studio-session="${session}"]')?.textContent.includes('Persistent session')`;
    await b.open(origin + path + "?app=local.studio.app");
    await b.wait(saved);
    await b.open("about:blank");
    await server.stop(ctx);
    // No policy replay can repopulate a lost document.
    rmSync(filename);
    cpSync(server.dataDir, backup, { recursive: true });
    server = await server.restart(ctx);
    origin = await signIn(b, server);
    await b.open(origin + path + "?app=local.studio.app");
    await b.wait(saved);
    stage(resolve(import.meta.dirname, ".."), studio);
    const file = resolve(studio, "server.ts");
    const source = readFileSync(file, "utf8");
    const broken = source.replace(
      "return old as Preferences;",
      'throw new Error("Intentional migration failure");',
    );
    assert.notEqual(source, broken);
    writeFileSync(file, broken);
    const { record } = await server.apply(ctx);
    assert.equal(record.stopped, null);
    await b.open(origin + "/");
    await b.wait(`!!document.querySelector('[data-studio-defaults-unavailable]')`);
    assert.ok(
      server.errors.some(
        (e) =>
          e.kind === "host" &&
          e.error.kind === "activation_failed" &&
          e.error.object === "local.studio.defaults-store" &&
          e.error.failure.kind === "broken" &&
          e.error.failure.error.message.includes("Intentional migration failure"),
      ),
      JSON.stringify(server.errors),
    );
    await b.open(origin + path + "?app=local.studio.app");
    await b.wait(`document.querySelector('[data-studio-add="${project}"]')?.disabled`);
    await b.click(`[data-studio-more="${session}"]`);
    await b.wait(
      `document.querySelector('[data-studio-action="delete"]')?.matches('[aria-disabled="true"], :disabled, [data-disabled]')`,
    );
    await b.open(origin + path + "?app=pi.coding.app");
    await b.wait(`document.querySelector('[data-message]')?.checkVisibility()`);
    await b.type("[data-message]", "Can you answer?");
    await b.click("[data-composer-send]");
    await b.wait(`document.body.innerText.includes('Still responding.')`);

    const live = await thingsStore(server.host, ctx);
    await live.makeWorkspace(
      {
        workspace: project,
        kind: SessionWorkspace.name,
        name: "After failure",
        input: {},
        by: { kind: "person", person: by.person },
      },
      ctx,
    );
    writeFileSync(file, source);
    assert.equal((await server.apply(ctx)).record.stopped, null);
    await b.open(origin + path + "?app=local.studio.app");
    await b.wait(saved);
    await b.wait(`document.querySelector('[data-studio-global-settings]')?.matches(':enabled')`);
    await b.wait(`document.body.innerText.includes('After failure')`);
    await b.open("about:blank");
    await server.close(ctx);
    stage(baseline, studio);
    server = await testServer({ plugins, dataDir: backup }, ctx);
    origin = await signIn(b, server);
    await b.open(origin + path + "?app=local.studio.app");
    await b.wait(saved);
    assert.equal(await b.evaluate(`document.body.innerText.includes('After failure')`), false);
  },
);

const v2 = process.env.STUDIO_UPGRADE_FROM_V2;
test(
  "Studio: migrate v2 preferences, serve legacy clients and persist floating tabs across restart",
  {
    skip: !v2,
    timeout: 90000,
  },
  async (t) => {
    const root = mkdtempSync(resolve(tmpdir(), "studio-v2-"));
    const studio = resolve(root, "studio");
    let server;
    t.after(async () => {
      try {
        await server?.close(ctx);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    stage(v2, studio);
    server = await testServer({ plugins: [studio] }, ctx);
    const config = resolve(server.dataDir, "pi.json");
    const before = {
      layout: { right: ["pi.vcs.changes"], bottom: ["pi.terminals.pane"] },
      sessions: {
        showBranches: false,
        createAction: "local.worktree-session.new-session",
        deleteAction: "local.worktree-session.delete-session",
      },
    };
    const after = { ...before, layout: { ...before.layout, floating: ["local.btw.pane"] } };
    const configure = (value) =>
      writeFileSync(config, JSON.stringify({ kinds: { "local.studio.defaults": { value } } }), {
        mode: 0o600,
      });
    async function check(version, expected) {
      const db = await thingsStore(server.host, ctx);
      const locate = async () => (await db.placesIn(db.pi, ctx)).find((row) => row.kind === version.name);
      let entry = await locate();
      for (let i = 0; !entry && i < 100; i++) {
        await delay(50);
        entry = await locate();
      }
      assert.ok(entry, JSON.stringify(server.errors));
      const { thing } = entry;
      const client = await server.client(await owner(server, ctx), ctx);
      const read = () =>
        client.root(
          async (context) =>
            (await context.get(version.contract, { workspace: db.pi, thing })).preferences.value,
          ctx,
        );
      let value = await read();
      for (let i = 0; i < 100 && !isDeepStrictEqual(value, expected); i++) {
        await delay(50);
        value = await read();
      }
      assert.deepEqual(value, expected);
    }
    configure(before);
    await check(DefaultsV2, before);
    // No policy replay: the new server must migrate the actual stored document.
    await server.stop(ctx);
    rmSync(config);
    stage(resolve(import.meta.dirname, ".."), studio);
    server = await server.restart(ctx);
    await check(Defaults, before);
    configure({ layout: after.layout });
    await check(Defaults, after);
    await check(DefaultsV2, before);
    await check(DefaultsV1, { layout: before.layout, sessions: { showBranches: false } });
    await server.stop(ctx);
    rmSync(config);
    server = await server.restart(ctx);
    await check(Defaults, after);
    assert.deepEqual(server.errors, []);
  },
);
