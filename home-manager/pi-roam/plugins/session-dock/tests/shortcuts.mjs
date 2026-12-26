import assert from "node:assert/strict";
import { readFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    // Exercise the Home Manager settings file without modifying the checkout.
    const copy = mkdtempSync(resolve(tmpdir(), "pi-view-shortcuts-"));
    t.after(() => rmSync(copy, { recursive: true, force: true }));
    cpSync(root, copy, { recursive: true, filter: (path) => !path.endsWith("/node_modules") });
    const shortcuts = {
      enable: true,
      showOnMobile: false,
      showIcons: true,
      showLabels: false,
      defaultIcons: { "pi.files.pane": "📁" },
      items: [{ part: "pi.files.pane" }, { part: "pi.terminals.pane" }],
    };
    const config = JSON.parse(readFileSync(resolve(root, "settings.json")));
    config.right.enable = false;
    config.bottom.enable = dock;
    if (dock) {
      config.shortcuts = shortcuts;
      config.bottom.defaultHeight = 38;
      config.bottom.items = ["pi.vcs.changes", "pi.terminals.pane"];
    }
    writeFileSync(resolve(copy, "settings.json"), JSON.stringify(config));

    const ui = await openPage({ plugins: [copy, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
    t.after(() => ui.close(ctx));
    const { server, browser: b } = ui;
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
