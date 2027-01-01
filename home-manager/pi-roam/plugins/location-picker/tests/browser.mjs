import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { subset } from "../../../tests/review.mjs";
import { studioRoot } from "../../studio/tests/fixtures/studio.mjs";

for (const studio of [false, true]) {
  test(
    `Location Picker in the standard ${studio ? "Studio" : "Coding"} project form`,
    { skip: BROWSER_SKIP, timeout: 90000 },
    async (t) => {
      const root = join(await subset(t, ["location-picker"]), "plugins", "location-picker");
      const page = await openPage(
        { plugins: studio ? [root, studioRoot] : [root], viewport: DESKTOP, as: owner },
        ctx,
      );
      t.after(() => page.close(ctx));
      const b = page.browser;
      const sample = join(page.server.home, "sample");
      mkdirSync(join(sample, "inner"), { recursive: true });
      const deep = "wide-".repeat(24);
      if (!studio) mkdirSync(join(sample, deep, ".hidden"), { recursive: true });
      await page.open(studio ? "/?app=uesyn.studio.app" : "/?app=pi.coding.app");
      const wait = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
      const click = async (selector) => {
        await wait(selector);
        await b.click(selector);
      };
      const child = '[data-location-child="sample"]';
      const trigger = '[data-coding-project-make] [data-location-trigger="row"]';
      const browse = '[data-command-row="Select in file browser…"]';
      if (studio) await click("[data-studio-new-project]");
      else {
        await click("[data-coding-new-more]");
        await click('[data-coding-new-entry="pi.coding.project"]');
      }
      await click(trigger);
      await wait(browse);
      await b.type("[data-command-menu] input", "~/sample/");
      await b.wait(
        `!document.querySelector('${browse}') && document.querySelector('[data-command-menu]')?.innerText.includes('inner')`,
      );
      await b.escape();
      await b.wait(`!document.querySelector('[data-command-menu]')`);
      if (!studio) {
        // A session scratch choice must never become a project's folder.
        await click(trigger);
        await click('[data-command-row="Scratch folder"]');
        await wait(child);
        assert.ok(
          await b.evaluate(
            `document.querySelector('[data-location-browser]').innerText.includes('needs a folder')`,
          ),
        );
        await b.escape();
        await b.wait(`!document.querySelector('[data-location-browser]')`);
        assert.ok(await b.evaluate(`document.querySelector('[data-things-make-go]').disabled`));
      }
      // Coding owns the form in its desktop rail, which unmounts on a phone.
      for (const viewport of studio ? [DESKTOP, PHONE] : [DESKTOP]) {
        await b.size(viewport);
        await click(trigger);
        await click(browse);
        await wait(child);
        assert.equal(
          await b.evaluate(`getComputedStyle(document.querySelector('[data-location-path]')).userSelect`),
          "text",
        );
        for (const scheme of ["light", "dark"]) {
          await b.colorScheme(scheme);
          assert.ok(
            await b.evaluate(
              `document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('[data-location-browser], [data-location-browser] fieldset')].every(e => e.scrollWidth <= e.clientWidth + 1)`,
            ),
          );
        }
        await b.click(child);
        await wait('[data-location-child="inner"]');
        if (!studio) {
          // Navigation reveals the last crumb. Toggling hidden folders must not undo a manual scroll.
          await click(`[data-location-child="${deep}"]`);
          const crumbs = `document.querySelector('[data-location-crumbs]')`;
          await b.wait(
            `document.querySelector('[data-location-path]').innerText.endsWith('${deep}') && ${crumbs}.scrollLeft > 0`,
          );
          await b.evaluate(`${crumbs}.scrollLeft = 0`);
          await click("[data-location-hidden]");
          await wait('[data-location-child=".hidden"]');
          assert.equal(await b.evaluate(`${crumbs}.scrollLeft`), 0);
          await click("[data-location-back]");
          await wait('[data-location-child="inner"]');
        }
        await click("[data-location-back]");
        await wait(child);
        if (studio && viewport === DESKTOP) {
          await b.escape();
          await b.wait(`!document.querySelector('[data-location-browser]')`);
          await wait(trigger);
        }
      }
      await b.click(child);
      await wait('[data-location-child="inner"]');
      await click("[data-location-pick]");
      await b.wait(`document.querySelector('${trigger}')?.innerText.includes('sample')`);
      await click("[data-things-make-go]");
      await b.wait(`!document.querySelector('[data-coding-project-make]') && location.pathname.includes('/w/')`);
      assert.deepEqual(page.server.pageErrors, []);
    },
  );
}
