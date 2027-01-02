import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { studioRoot } from "./fixtures/studio.mjs";

test(
  "Studio keeps session controls in the standard bar and views in a separate row",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const page = await openPage({ plugins: [studioRoot], viewport: PHONE, as: owner }, ctx);
    t.after(() => page.close(ctx));
    const b = page.browser;
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const absent = (selector) => b.wait(`!document.querySelector('${selector}')`);
    await page.open("/?app=uesyn.studio.app");
    await visible("[data-title-bar] [data-studio-toggle]");
    await visible("[data-title-bar] [data-account]");
    assert.equal(await b.evaluate(`document.querySelectorAll('[data-studio-toggle]').length`), 1);
    assert.equal(await b.evaluate(`!!document.querySelector('h1 [data-studio-toggle]')`), false);
    await visible('[data-title-bar] [data-studio-sheet="sessions"]');
    await absent('[data-title-bar] [data-studio-sheet="views"]');
    await b.click("[data-studio-toggle]");
    await b.wait(`!!document.querySelector('[data-studio-sidebar][hidden]')`);
    await b.click("[data-studio-toggle]");
    await visible("[data-studio-sidebar]");
    await b.size(DESKTOP);
    const left = '[data-studio-edge="left"]';
    await visible(left);
    const arrow = `getComputedStyle(document.querySelector('${left} svg')).opacity`;
    await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    await b.wait(`${arrow} === "0"`);
    const box = await b.box(left);
    await b.call("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: box.x + box.width / 2, y: box.y + box.height / 2,
    });
    await b.wait(`${arrow} === "1"`);
    await b.click(left);
    await visible(left + '[aria-expanded="false"]');
    await b.click(left);
    await visible(left + '[aria-expanded="true"]');
    await absent("[data-studio-toggle]");
    await absent("[data-studio-view-bar]");
    await b.size(PHONE);
    await page.open("/?app=pi.coding.app");
    await visible("[data-coding-rail-open]");
    await absent("[data-studio-view-bar]");
    await visible("[data-title-bar] [data-account]");
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Studio follows the browser's Japanese locale on desktop and phone",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const page = await openPage({ plugins: [studioRoot], viewport: DESKTOP, as: owner }, ctx);
    t.after(() => page.close(ctx));
    const b = page.browser;
    const { identifier } = await b.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(navigator, 'languages', { value: ['ja-JP', 'en'] });`,
    });
    try {
      await page.open("/?app=uesyn.studio.app");
      for (const viewport of [DESKTOP, PHONE]) {
        await b.size(viewport);
        for (const scheme of ["light", "dark"]) {
          await b.colorScheme(scheme);
          const control = viewport === PHONE ? "[data-studio-toggle]" : '[data-studio-edge="left"]';
          await b.wait(`document.querySelector('${control}[aria-label="ワークスペース一覧の表示切り替え"]')?.checkVisibility()`);
          await b.wait(`document.querySelector('[data-studio-archive]')?.innerText.includes('アーカイブ')`);
          assert.equal(await b.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
        }
      }
      assert.deepEqual(page.server.pageErrors, []);
    } finally {
      await b.call("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
  },
);
