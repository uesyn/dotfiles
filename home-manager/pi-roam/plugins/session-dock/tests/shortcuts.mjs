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
for (const dock of [false, true]) {
  test(`shortcuts above Chat, session dock: ${dock}`, { skip: BROWSER_SKIP, timeout: 60000 }, async (t) => {
    const value = dock
      ? {
          showOnMobile: false,
          defaultIcons: { "pi.files.pane": "📁" },
          shortcutItems: [{ part: "pi.files.pane" }, { part: "pi.terminals.pane" }],
          bottomHeight: 38,
          bottomItems: ["pi.vcs.changes", "pi.terminals.pane"],
        }
      : { rightEnabled: false, bottomEnabled: false };
    const ui = await openPage(
      { plugins: [root, TEST_MODEL_PROVIDER], ownServer: "edits pi.json", as: owner, viewport: DESKTOP },
      ctx,
    );
    t.after(() => ui.close(ctx));
    const { server, browser: b } = ui;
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
    const files = '[data-view-shortcut="pi.files.pane"]';
    await b.wait(`!!document.querySelector('${files}')`);
    assert.ok(
      await b.evaluate(`(() => {
      const bar = document.querySelector('[data-view-shortcuts]');
      const rect = bar.getBoundingClientRect();
      const titleRow = document.querySelector('[data-coding-area] > [data-pane-layout] > [data-title-row]');
      const titleHeight = titleRow ? parseFloat(getComputedStyle(titleRow).paddingBlockStart) : 0;
      return rect.height > 0 && rect.top >= titleHeight && rect.bottom <= document.querySelector('[data-coding-add]').getBoundingClientRect().top
        && rect.right - bar.lastElementChild.getBoundingClientRect().right < 12;
    })()`),
    );

    if (!dock) assert.ok(await b.evaluate(`!!document.querySelector('${files} svg')`));
    assert.equal(await b.evaluate(`document.querySelector('${files}').textContent`), dock ? "📁" : "");
    if (dock) {
      assert.ok(
        await b.evaluate(`!!document.querySelector('[data-coding-session] > section button[aria-expanded]')`),
      );
      assert.ok(await b.evaluate(`!!document.querySelector('[data-view-shortcut="pi.terminals.pane"] svg')`));
    }
    if (dock) {
      await b.click('[data-view-shortcut="pi.terminals.pane"]');
      await b.wait(`!!document.querySelector('[aria-label="Terminal height"][aria-valuenow="38"]')`);
      await b.click('[data-dock-part="pi.vcs.changes"]');
      await b.wait(`!!document.querySelector('[data-dock-body="pi.vcs.changes"]:not([hidden])')`);
      await b.click('[data-dock-part="pi.vcs.changes"]');
    }
    await b.click("[data-coding-add]");
    await b.wait(`!!document.querySelector('[data-coding-add-item="pi.files.pane"]')`);
    const label = await b.evaluate(
      `document.querySelector('[data-coding-add-item="pi.files.pane"]').innerText.trim()`,
    );
    assert.ok(label);
    assert.equal(await b.evaluate(`document.querySelector('${files}').title`), label);
    assert.equal(await b.evaluate(`document.querySelector('${files}').getAttribute('aria-label')`), label);
    assert.equal(
      await b.evaluate(`!!document.querySelector('[data-coding-add-item="local.view-shortcuts.bar"]')`),
      false,
    );
    await b.escape();
    if (!dock) {
      // Exercise the native lower panel. Don't pin whether Files opens below
      // or to the right: side.open chooses the group, not the shortcut.
      await b.click('[data-view-shortcut="pi.terminals.pane"]');
      await b.wait(`!!document.querySelector('[data-pane-body][data-pane="side:pi.terminals.pane"]')`);
    }
    await b.click(files);
    await b.wait(`!!document.querySelector('[data-pane-body][data-pane="side:pi.files.pane"]')`);
    assert.ok(await b.evaluate(`!!document.querySelector('[data-pane-body][data-pane="transcript"]')`));
    const groups = await b.evaluate(`document.querySelectorAll('[data-coding-add]').length`);
    if (dock) assert.equal(groups, 2);
    else assert.ok(groups >= 2);
    await b.click('[data-pane-tab="transcript"]');
    await b.wait(`!!document.querySelector('[data-coding-area="transcript"]')`);
    await b.click(files);
    await b.wait(`!!document.querySelector('[data-coding-area="side:pi.files.pane"]')`);
    assert.equal(await b.evaluate(`document.querySelectorAll('[data-coding-add]').length`), groups);
    await b.click('[data-pane-tab="transcript"]');
    await b.wait(`!!document.querySelector('[data-coding-area="transcript"]')`);
    await b.size(PHONE);
    await b.wait(`!!document.querySelector('[data-coding-strip-form]')`);
    if (dock) {
      // The custom configuration opts out only on narrow screens.
      await b.wait(`!document.querySelector('[data-view-shortcuts]')`);
      return;
    }
    await b.wait(`!!document.querySelector('[data-view-shortcuts][data-mobile]')`);
    const point = await b.evaluate(`(() => {
      const r = document.querySelector('${files}').getBoundingClientRect();
      const strip = document.querySelector('[data-coding-strip-form]').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2,
        fits: r.width >= 44 && r.height >= 44 && r.bottom <= strip.top };
    })()`);
    assert.ok(point.fits);
    await b.call("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: point.x, y: point.y }],
    });
    await b.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await b.wait(`!!document.querySelector('[data-coding-strip-body="side:pi.files.pane"]')`);
  });
}

test(
  "pi.json only reapplies changed fields after a Settings edit",
  { skip: BROWSER_SKIP, timeout: 60000 },
  async (t) => {
    const ui = await openPage(
      { plugins: [root], ownServer: "edits pi.json", as: owner, viewport: DESKTOP },
      ctx,
    );
    t.after(() => ui.close(ctx));
    const { server, browser: b } = ui;
    const kind = "local.session-dock.settings";
    const { pi, id } = await server.host.root(
      async (c) => ({
        pi: await (await c.get(Things, {})).pi({}, c),
        id: (await c.get(OneThing, { kind })).thing.value,
      }),
      ctx,
    );
    const write = (rightWidth, showLabels) =>
      writeFileSync(
        resolve(server.dataDir, "pi.json"),
        JSON.stringify({ kinds: { [kind]: { value: { rightWidth, showLabels } } } }),
      );
    const path = `/w/${pi}/t/${id}/settings`;
    write(42, true);
    await ui.open(path);
    const labels = 'input[name="showLabels"]';
    await b.wait(`document.querySelector('${labels}')?.checked`);
    await b.click(labels);
    await b.wait(`!!document.querySelector('${labels}:enabled:not(:checked)')`);
    write(45, true);
    await b.wait(`document.querySelector('input[name="rightWidth"]')?.value === '45'`);
    await ui.open(path);
    await b.wait(`!!document.querySelector('${labels}:enabled')`);
    assert.equal(await b.evaluate(`document.querySelector('${labels}').checked`), false);
    write(46, false);
    await b.wait(`document.querySelector('input[name="rightWidth"]')?.value === '46'`);
    write(46, true);
    await b.wait(`document.querySelector('${labels}').checked`);
  },
);
