import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Defaults } from "../defaults.ts";
import { companions } from "./fixtures/studio.mjs";
import { subset } from "../../../tests/review.mjs";

test("Studio stores policy in its own namespace and retains it without replay", async (t) => {
  assert.equal(Defaults.name, "uesyn.studio.defaults");
  let server = await testServer({ plugins: [await subset(t, ["studio", ...companions])] }, ctx);
  t.after(() => server.close(ctx));
  const config = resolve(server.dataDir, "pi.json");
  const expected = {
    sidebar: { width: 317 },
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
  server = await server.restart(ctx);
  await check();
  assert.deepEqual(server.errors, []);
});
