import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
  BROWSER_SKIP,
  DESKTOP,
  PHONE,
  TEST_MODEL_PROVIDER,
  openPage,
  owner,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

const root = resolve(import.meta.dirname, "..");
const app = "?app=local.studio.app";
for (const withWorktrees of [false, true]) {
  test(
    `Studio session list and native panes (Worktrees: ${withWorktrees})`,
    {
      skip: BROWSER_SKIP || (withWorktrees && !process.env.STUDIO_WORKTREES),
      timeout: 100000,
    },
    async (t) => {
      const managed = withWorktrees && !!process.env.STUDIO_START;
      const plugins = [root, TEST_MODEL_PROVIDER];
      if (withWorktrees) plugins.push(resolve(process.env.STUDIO_WORKTREES));
      if (managed) plugins.push(resolve(process.env.STUDIO_START));
      const page = await openPage({ plugins, viewport: DESKTOP, as: owner }, ctx);
      t.after(() => page.close(ctx));
      const b = page.browser;
      const db = await thingsStore(page.server.host, ctx);
      if (managed) await db.setDefaultApp({ app: "pi.home.app" }, ctx);
      const provider = await testModelProvider(
        page.server,
        { workspace: db.pi, by: page.as, script: ["reply"] },
        ctx,
      );
      if (!withWorktrees) execFileSync("git", ["init", "-b", "main"], { cwd: page.server.home });
      const project = await db.makeWorkspace(
        {
          workspace: db.pi,
          kind: Project.name,
          name: "Demo",
          input: { folder: page.server.home, model: { provider, model: "faux-1", thinking: "off" } },
          by: { kind: "person", person: page.as.person },
        },
        ctx,
      );
      const wait = (selector) => b.wait(`!!document.querySelector('${selector}')`);
      if (managed) {
        // The first owner page updates the preference without redirecting
        // an explicit app URL. The next bare Home visit is checked below.
        await page.open("/?app=pi.coding.app");
        await wait("[data-coding-rail-foot]");
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio]')`), false);
      }
      await page.open(`/w/${db.pi}/${project}${app}`);
      const add = `[data-studio-add="${project}"]`;
      await wait(add);
      await wait("[data-studio-empty]");
      const separator = '[data-studio-sidebar] [role="separator"]';
      await b.drag(separator, 365, 350);
      await b.wait(`document.querySelector('[data-studio-sidebar]').getBoundingClientRect().width > 300`);
      await b.click("[data-studio-toggle]");
      await wait("[data-studio-sidebar][hidden]");
      await b.click("[data-studio-toggle]");
      await wait("[data-studio-sidebar]:not([hidden])");
      assert.equal(
        await b.evaluate(`!!document.querySelector('[data-coding-start-composer],[data-worktrees-start]')`),
        false,
      );
      await b.click("[data-command-menu-button]");
      await wait('[data-command-row="New session"]');
      await b.click('[data-command-row="New session"]');
      await b.wait(`document.activeElement?.matches('${add}')`);
      if (withWorktrees) {
        await wait('[data-studio-method] option[value="local.worktrees.new-session"]');
        await b.evaluate(`(() => { const s = document.querySelector('[data-studio-method]');
        s.value = 'local.worktrees.new-session'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await b.click(add);
        await wait("[data-worktrees-start]");
        await b.wait(`document.body.innerText.includes('Local only')`);
        await b.evaluate(
          `Array.from(document.querySelectorAll('button')).find(b => b.innerText === 'Use Local').click()`,
        );
        await b.wait(
          `Array.from(document.querySelectorAll('button')).some(b => b.innerText === 'Start session' && !b.disabled)`,
        );
        await b.evaluate(
          `Array.from(document.querySelectorAll('button')).find(b => b.innerText === 'Start session').click()`,
        );
      } else {
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-method]')`), false);
        await b.click(add);
      }
      await wait("[data-studio-tab][aria-current]");
      await wait("[data-studio-session][aria-current]");
      const id = await b.evaluate(`document.querySelector('[data-studio-tab]').dataset.studioTab`);
      if (!withWorktrees) {
        await b.wait(
          `document.querySelector('[data-studio-session][aria-current]')?.textContent.includes('main')`,
        );
        await wait("[data-studio] [data-message]");
        await b.type("[data-studio] [data-message]", "studio draft");
        await b.click(add);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 2`);
        const second = await b.box("[data-studio-tab][aria-current]");
        await b.drag(`[data-studio-tab="${id}"]`, second.x + second.width / 2, second.y + second.height / 2);
        await b.wait(`document.querySelectorAll('[data-studio-tab]')[1]?.dataset.studioTab === '${id}'`);
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-studio] [data-message]')?.textContent.includes('studio draft') || document.querySelector('[data-studio] [data-message]')?.value?.includes('studio draft')`,
        );
      }
      await wait('[data-studio-explorer="pi.files.pane"]');
      assert.ok(
        await b.evaluate(
          `document.querySelector('[data-coding-session]').getBoundingClientRect().width > innerWidth / 2`,
        ),
      );
      const files = '[data-studio-panel="pi.files.pane"]';
      const terminal = '[data-studio-panel="pi.terminals.pane"]';
      // Start with only a bottom split. A plain side.open would put Files
      // alongside Terminals, even if Terminals is currently folded.
      await b.click(terminal);
      await wait(terminal + '[aria-pressed="true"]');
      const fileTool = '[data-studio-tool="pi.files.pane"]';
      for (const folded of [false, true]) {
        if (folded) {
          await b.click(terminal);
          await wait(terminal + '[aria-pressed="false"]');
        }
        await b.click(files);
        await wait(files + '[aria-pressed="true"]');
        await wait(fileTool + "[data-focused]");
        await b.wait(`!document.querySelector('[data-coding-add-menu]')`);
        await b.wait(
          `document.activeElement?.closest('[data-pane-body]')?.dataset.pane === 'side:pi.files.pane'`,
        );
        assert.equal(
          await b.evaluate(`document.querySelector('${terminal}').getAttribute('aria-pressed')`),
          String(!folded),
        );
        const chatBox = await b.box('[data-pane-tab="transcript"]');
        const filesBox = await b.box('[data-pane-tab="side:pi.files.pane"]');
        assert.ok(filesBox.x > chatBox.x && filesBox.y === chatBox.y);
        await b.click(fileTool);
        await wait(files + '[aria-pressed="false"]:enabled');
      }
      await b.click(terminal);
      await wait(terminal + '[aria-pressed="true"]');
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait('[data-studio-tool="pi.terminals.pane"][data-focused]');
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait(terminal + '[aria-pressed="false"]:enabled');
      await b.click('[data-studio-explorer="pi.files.pane"]');
      await wait('[data-coding-area="side:pi.files.pane"]');
      await b.evaluate(`(() => { const s = document.querySelector('[aria-label="Preferred tool"]');
      s.value = 'pi.terminals.pane'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await b.click('[data-studio-explorer="pi.terminals.pane"]');
      await wait('[data-studio] [aria-label="Files"]');
      await wait('[data-coding-area="side:pi.terminals.pane"]');
      // A panel is the whole split, not its default tab. Verify actual
      // geometry and preserved tab nodes, not just the button indicators.
      const changes = '[data-studio-tool="pi.vcs.changes"]';
      const body = (key) => `[data-pane-body][data-pane="${key}"]`;
      const shown = (key, visible) =>
        b.wait(`document.querySelector('${body(key)}')?.checkVisibility() === ${visible}`);
      const chat = "transcript",
        review = "side:pi.vcs.changes",
        term = "side:pi.terminals.pane";
      await wait(files + '[aria-pressed="true"]');
      await b.click(changes);
      await shown(review, true);
      const before = await b.box(body(chat));
      const originalTabs = await b.evaluate(
        `Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`,
      );
      assert.ok(originalTabs.includes("side:pi.files.pane") && originalTabs.includes(review));
      await b.click(files);
      await wait(files + '[aria-pressed="false"]');
      await shown(review, false);
      await shown(term, true);
      assert.ok((await b.box(body(chat))).width > before.width + 50);
      await b.click(terminal);
      await wait(terminal + '[aria-pressed="false"]');
      await shown(term, false);
      assert.ok((await b.box(body(chat))).height > before.height + 50);
      await b.click(files);
      await shown(review, true);
      await shown(term, false);
      if (!withWorktrees) {
        // The native zoom temporarily removes every split divider.
        await b.click('[data-pane-tab="transcript"]');
        for (const zoomed of [true, false]) {
          await b.click("[data-command-menu-button]");
          await wait('[data-command-row="Zoom the pane"]');
          await b.click('[data-command-row="Zoom the pane"]');
          await b.wait(`!!document.querySelector('[data-zoomed]') === ${zoomed}`);
        }
        await shown(review, true);
        await shown(term, false);
      }
      await b.click(terminal);
      await shown(term, true);
      assert.deepEqual(await b.box(body(chat)), before);
      // Repeated panel presses never add or remove a native tab.
      for (const button of [files, terminal, files, terminal]) await b.click(button);
      await shown(review, true);
      await shown(term, true);
      assert.deepEqual(
        await b.evaluate(`Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`),
        originalTabs,
      );
      await b.click(files);
      await shown(review, false);
      await b.click(changes);
      await shown(review, true);
      await wait(files + '[aria-pressed="true"]');
      if (!withWorktrees) {
        // Move Files below Chat. The right panel now contains only Changes,
        // and the bottom panel must fold both Files and Terminals together.
        const zone = await b.box(body(term));
        const fileTab = '[data-pane-tab="side:pi.files.pane"]';
        const termTab = '[data-pane-tab="side:pi.terminals.pane"]';
        await b.drag(fileTab, zone.x + zone.width / 2, zone.y + zone.height / 2);
        await b.wait(
          `document.querySelector('${fileTab}')?.getBoundingClientRect().top === document.querySelector('${termTab}')?.getBoundingClientRect().top`,
        );
        await b.click(terminal);
        await shown(review, true);
        for (const tab of [fileTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility() === false`);
        await b.click(files);
        await shown(review, false);
        await b.click(terminal);
        for (const tab of [fileTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility()`);
        await b.click(files);
        await shown(review, true);
        // Files is a singleton. Closing the last right tab must not let
        // the right control reopen or move the bottom group's Files.
        await b.click('[data-pane-tab="side:pi.vcs.changes"]');
        await wait(changes + "[data-focused]");
        await b.click(changes);
        await wait(files + '[aria-pressed="false"]:disabled');
        await wait(terminal + '[aria-pressed="true"]');
        await wait(fileTab);
        await b.click(`[data-studio-close]:not([data-studio-close="${id}"])`);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 1`);
      }
      await b.click('[aria-label="Customize tools"]');
      await wait("[popover]:popover-open");
      await b.click('[aria-label="↓ Terminals"]');
      await b.wait(
        `document.querySelectorAll('[data-studio-tool]')[1]?.dataset.studioTool === 'pi.terminals.pane'`,
      );
      assert.deepEqual(page.server.pageErrors, []);
      await b.click('[aria-label="Customize tools"]');
      await b.click(terminal);
      await wait(terminal + '[aria-pressed="false"]');
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() === false`,
      );
      // A managed owner page sets the real Start app. No app query on Home.
      await page.open(managed ? "/" : `/${app}`);
      await b.wait(`document.querySelector('[data-studio-sidebar]').getBoundingClientRect().width > 300`);
      await wait(`[data-studio-tab="${id}"][aria-current]`);
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() === false`,
      );
      if (!withWorktrees) {
        await b.click(add);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 2`);
        const other = await b.evaluate(
          `document.querySelector('[data-studio-tab][aria-current]').dataset.studioTab`,
        );
        await b.click(terminal);
        await wait(terminal + '[aria-pressed="true"]');
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() === false`,
        );
        // Switch back and forth to verify both independent saved states.
        await b.click(`[data-studio-tab="${other}"]`);
        await wait(`[data-studio-tab="${other}"][aria-current]`);
        await wait(terminal + '[aria-pressed="true"]');
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() === false`,
        );
        await b.size(PHONE);
        await wait("[data-studio][data-phone]");
        await b.size(DESKTOP);
        await wait("[data-studio]:not([data-phone])");
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() === false`,
        );
        await db.removeWorkspace({ workspace: other }, ctx);
        await b.wait(`!document.querySelector('[data-studio-close="${other}"]')`);
      }
      await b.size(PHONE);
      await wait("[data-studio][data-phone]");
      await wait("[data-studio-sidebar][hidden]");
      await b.click("[data-studio-toggle]");
      await wait("[data-studio-sidebar]:not([hidden])");
      await b.click("[data-studio-toggle]");
      await wait("[data-studio-sidebar][hidden]");
      await b.click(`[data-studio-close="${id}"]`);
      await wait("[data-studio-empty]");
      assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tab]')`), false);
      await b.click(`[data-studio-session="${id}"]`);
      await wait(`[data-studio-tab="${id}"][aria-current]`);
      if (!withWorktrees) {
        await db.setOpensWith(
          { workspace: project, opensWith: { kind: "app", app: "local.studio.app" } },
          ctx,
        );
        await page.open(`/w/${db.pi}/${project}`);
        await wait(add);
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-add="${db.pi}"]')`), false);
        await b.click(`[data-studio-session="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.click("[data-studio-toggle]");
        await wait(add);
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-add="${db.pi}"]')`), false);
      }
      assert.deepEqual(page.server.pageErrors, []);
    },
  );
}
