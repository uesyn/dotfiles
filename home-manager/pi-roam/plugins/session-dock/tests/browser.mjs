import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
  BROWSER_SKIP,
  DESKTOP,
  PHONE,
  TEST_MODEL_PROVIDER,
  openPage,
  owner,
  testHarness,
} from "@earendil-works/pi-roam/v1/testing";

const root = resolve(import.meta.dirname, "..");
test("Threads beside both Chat and Terminal", { skip: BROWSER_SKIP, timeout: 60000 }, async (t) => {
  const plugins = [root, resolve(root, "../threads")];
  const ui = await openPage(
    { plugins: [...plugins, TEST_MODEL_PROVIDER], ownServer: "edits pi.json", as: owner, viewport: DESKTOP },
    ctx,
  );
  t.after(() => ui.close(ctx));
  const { server, browser: b } = ui;
  const value = {
    rightItems: ["local.threads.changes", "pi.files.pane", "pi.vcs.changes"],
    bottomItems: ["pi.terminals.pane"],
    rightWidth: 42,
    bottomHeight: 32,
  };
  writeFileSync(
    resolve(server.dataDir, "pi.json"),
    JSON.stringify({ kinds: { "local.session-dock.settings": { value } } }),
  );
  const { pi, machine } = await server.host.root(
    async (c) => ({
      machine: (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
      pi: await (await c.get(Things, {})).pi({}, c),
    }),
    ctx,
  );
  const h = await testHarness(server, { plugins: [], location: { machine, folder: server.home } }, ctx);
  t.after(() => h.close(ctx));
  await ui.open(`/w/${pi}/${h.session}`);
  const toggle = '[data-dock-part="local.threads.changes"]';
  const shortcut = '[data-view-shortcut="local.threads.changes"]';
  const grip = '[aria-label="Threads width"]';
  await b.wait(`!!document.querySelector('${toggle}')`);
  await b.click(shortcut);
  await b.wait(`!!document.querySelector('${grip}')`);
  await b.click('[data-view-shortcut="pi.terminals.pane"]');
  await b.wait(`!!document.querySelector('[aria-label="Terminal height"]')`);
  assert.ok(
    await b.evaluate(`(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const right = box('section[aria-label="Threads"]');
      const terminal = box('section[aria-label="Terminal"]');
      const area = box('[data-coding-area]');
      return right.width > 200 && right.top <= area.top && right.bottom >= terminal.bottom - 1 &&
        Math.abs(terminal.right - right.left) < 1 && Math.abs(area.right - right.left) < 1;
    })()`),
  );
  // Clicking the bottom grip must not resize by half the header height.
  const height = '[aria-label="Terminal height"]';
  await b.click(height);
  assert.equal(await b.evaluate(`document.querySelector('${height}').getAttribute('aria-valuenow')`), "32");
  await b.evaluate(
    `document.querySelector('${grip}').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft',bubbles:true}))`,
  );
  await b.wait(`document.querySelector('${grip}').getAttribute('aria-valuenow') === '45'`);
  await b.wait(`!!document.querySelector('section[aria-label="Threads"] [data-threads-hidden]')`);
  await b.click('[data-view-shortcut="pi.files.pane"]');
  await b.wait(`!!document.querySelector('[data-view-shortcut="pi.files.pane"][aria-pressed="true"]')`);
  assert.ok(
    await b.evaluate(
      `!!document.querySelector('[data-dock-body="local.threads.changes"][hidden] [data-threads-hidden]')`,
    ),
  );
  await b.click(toggle);
  await b.wait(`!!document.querySelector('${shortcut}[aria-pressed="true"]')`);
  await b.click(toggle);
  await b.wait(`!document.querySelector('${grip}')`);
  // Native + temporarily owns its view, but closing it restores the mounted dock tab.
  await b.click(toggle);
  await b.wait(`!!document.querySelector('${grip}')`);
  await b.click("[data-coding-add]");
  await b.wait(`!!document.querySelector('[data-coding-add-item="local.threads.changes"]')`);
  await b.click('[data-coding-add-item="local.threads.changes"]');
  await b.wait(
    `!document.querySelector('${toggle}') && !!document.querySelector('[data-dock-body="local.threads.changes"][hidden] [data-threads-hidden]')`,
  );
  await b.click('[data-pane-close="side:local.threads.changes"]');
  await b.wait(`!!document.querySelector('${toggle}[aria-expanded="true"]')`);
  await b.click(toggle);
  await b.size(PHONE);
  await b.wait(`!document.querySelector('${toggle}')`);
  await b.click(shortcut);
  await b.wait(`!!document.querySelector('[data-coding-area] [data-threads-hidden]')`);
  await b.size(DESKTOP);
  await b.wait(`!!document.querySelector('[data-dock]') && !document.querySelector('${toggle}')`);
});
