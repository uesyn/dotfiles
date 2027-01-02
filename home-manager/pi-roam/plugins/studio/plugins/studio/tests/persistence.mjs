import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Defaults } from "../defaults.ts";
import { companions } from "./fixtures/studio.mjs";
import { subset } from "../../../tests/review.mjs";

test("Studio stores policy in its own namespace and retains it without replay", async (t) => {
  assert.equal(Defaults.name, "uesyn.studio.defaults");
  const root = await subset(t, ["studio", ...companions]);
  // Stage a v1 store with the original four icons, then upgrade without pi.json.
  const file = resolve(root, "plugins/studio/server.ts");
  const current = readFileSync(file, "utf8");
  const legacy = current.replace("version: 3,", "version: 1,");
  assert.match(legacy, /version: 1,/);
  const defaults = resolve(root, "plugins/studio/defaults.ts");
  const schema = readFileSync(defaults, "utf8");
  writeFileSync(defaults, schema
    .replaceAll("version: 2,", "version: 1,")
    .replace("sidebar: obj({", "sidebar: obj({ lowerHeight: opt(int()),")
    .replace("const layout = {", "const layout = { filer: opt(str()),")
    .replace("icons: map(oneOf(...iconNames))", 'icons: map(oneOf("folder", "branch", "chat", "columns"))'));
  writeFileSync(file, legacy);
  symlinkSync(resolve(import.meta.dirname, "../../../node_modules"), resolve(root, "node_modules"), "dir");
  const prior = await import(defaults);
  let server = await testServer({ plugins: [root] }, ctx);
  t.after(() => server.close(ctx));
  const config = resolve(server.dataDir, "pi.json");
  const expected = {
    sidebar: { width: 317 },
    icons: { "uesyn.threads.inbox": "branch" },
    sessions: { showBranches: false },
    layout: { floating: ["uesyn.btw.pane"] },
  };
  const previous = {
    ...expected,
    sidebar: { ...expected.sidebar, lowerHeight: 45 },
    layout: { ...expected.layout, filer: "uesyn.explorer.tree" },
  };
  writeFileSync(config, JSON.stringify({ kinds: { [Defaults.name]: { value: previous } } }), { mode: 0o600 });
  async function check(contract, stored) {
    const db = await thingsStore(server.host, ctx);
    const locate = async () => (await db.placesIn(db.pi, ctx)).find((row) => row.kind === Defaults.name);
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
          (await context.get(contract, { workspace: db.pi, thing })).preferences.value,
        ctx,
      );
    let value = await read();
    for (let i = 0; i < 100 && !isDeepStrictEqual(value, stored); i++) {
      await delay(50);
      value = await read();
    }
    assert.deepEqual(value, stored);
  }
  await check(prior.Defaults.contract, previous);
  await server.stop(ctx);
  rmSync(config);
  writeFileSync(file, current);
  writeFileSync(defaults, schema);
  server = await server.restart(ctx);
  await check(Defaults.contract, expected);
  assert.deepEqual(server.errors, []);
});
