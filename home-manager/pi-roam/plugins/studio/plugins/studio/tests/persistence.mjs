import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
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
  const legacy = current
    .replace("version: 2,", "version: 1,")
    .replace("schema: Preferences,", "schema: LegacyPreferences,");
  assert.match(legacy, /version: 1,/);
  const defaults = resolve(root, "plugins/studio/defaults.ts");
  const schema = readFileSync(defaults, "utf8");
  writeFileSync(defaults, schema + `
    export const LegacyPreferences = optionalFields({
      ...fields, icons: map(oneOf("folder", "branch", "chat", "columns")),
    });
  `);
  writeFileSync(file, `import { LegacyPreferences } from "./defaults.ts";\n${legacy}`);
  let server = await testServer({ plugins: [root] }, ctx);
  t.after(() => server.close(ctx));
  const config = resolve(server.dataDir, "pi.json");
  const expected = {
    sidebar: { width: 317 },
    icons: { "uesyn.explorer.tree": "branch" },
    sessions: { showBranches: false },
    layout: { floating: ["uesyn.btw.pane"] },
  };
  writeFileSync(config, JSON.stringify({ kinds: { [Defaults.name]: { value: expected } } }), { mode: 0o600 });
  async function check() {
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
          (await context.get(Defaults.contract, { workspace: db.pi, thing })).preferences.value,
        ctx,
      );
    let value = await read();
    for (let i = 0; i < 100 && !isDeepStrictEqual(value, expected); i++) {
      await delay(50);
      value = await read();
    }
    assert.deepEqual(value, expected);
  }
  await check();
  await server.stop(ctx);
  rmSync(config);
  writeFileSync(file, current);
  writeFileSync(defaults, schema);
  server = await server.restart(ctx);
  await check();
  assert.deepEqual(server.errors, []);
});
