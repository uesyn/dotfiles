import assert from "node:assert/strict";
import { writeFileSync, symlinkSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, withTicks } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { DockSettings } from "../settings.ts";

test(
  "read-only pi.json: a saved override survives restart and unrelated file changes",
  { timeout: 60000 },
  async (t) => {
    let server = await testServer({ plugins: [resolve(import.meta.dirname, "..")] }, ctx);
    t.after(() => server.close(ctx));
    const person = await owner(server, ctx);
    const target = await server.host.root(
      async (c) => ({
        workspace: await (await c.get(Things, {})).pi({}, c),
        thing: (await c.get(OneThing, { kind: DockSettings.name })).thing.value,
      }),
      ctx,
    );
    function generation(n: number, rightWidth: number, bottomHeight: number) {
      const file = resolve(server.dataDir, `config-${n}.json`);
      writeFileSync(
        file,
        JSON.stringify({ kinds: { [DockSettings.name]: { value: { rightWidth, bottomHeight } } } }),
        { mode: 0o444 },
      );
      const next = resolve(server.dataDir, "next");
      symlinkSync(file, next);
      renameSync(next, resolve(server.dataDir, "pi.json"));
    }
    generation(1, 42, 32);
    server = await server.restart(ctx);
    const first = await server.client(person, ctx);
    await first.root(async (c) => {
      const dock = withTicks(await c.get(DockSettings.contract, target), "edit");
      assert.equal(dock.config.value.rightWidth, 42);
      await dock.change({ rightWidth: 55 }, c);
    }, ctx);
    generation(2, 42, 35);
    server = await server.restart(ctx);
    const second = await server.client(person, ctx);
    await second.root(async (c) => {
      const dock = withTicks(await c.get(DockSettings.contract, target), "read");
      assert.equal(dock.config.value.bottomHeight, 35);
      assert.equal(dock.config.value.rightWidth, 55);
    }, ctx);
  },
);
