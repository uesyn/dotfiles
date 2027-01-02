import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { fixtureGit } from "../../../tests/review.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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
  person,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { chooseLayout, closeLayout, openLayout } from "./fixtures/settings.mjs";

import { dragDivider } from "./fixtures/divider.mjs";
import { studioRoot as root } from "./fixtures/studio.mjs";
const app = "?app=uesyn.studio.app";
for (const git of [true, false]) {
  test(
    `Studio session list and suite panes (Git: ${git})`,
    {
      skip: BROWSER_SKIP,
      timeout: 160000,
    },
    async (t) => {
      const plugins = [root, TEST_MODEL_PROVIDER, resolve(import.meta.dirname, "fixtures/floating")];
      const page = await openPage(
        { plugins, viewport: DESKTOP, as: owner, ownServer: "Changes pi.json" },
        ctx,
      );
      t.after(() => page.close(ctx));
      writeFileSync(
        resolve(page.server.dataDir, "pi.json"),
        JSON.stringify({
          kinds: {
            "uesyn.studio.defaults": {
              value: { layout: { right: [] }, activityBar: { order: ["test.floating.launcher"], hidden: [] } },
            },
          },
        }),
        { mode: 0o600 },
      );
      const b = page.browser;
      const db = await thingsStore(page.server.host, ctx);
      const provider = await testModelProvider(
        page.server,
        { workspace: db.pi, by: page.as, script: ["reply"] },
        ctx,
      );
      if (git) {
        const run = fixtureGit(page.server.home);
        run("init", "-qb", "main");
        run("commit", "--allow-empty", "-qm", "initial");
      }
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
      if (!git) {
        // Studio must respect the owner's choice of another Start app.
        await db.setDefaultApp({ app: "pi.coding.app" }, ctx);
        await page.open("/");
        await wait("[data-coding-rail-foot]");
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio]')`), false);
      }
      await page.open(`/w/${db.pi}/${project}${app}`);
      const add = `[data-studio-add="${project}"]`;
      const settings = `[data-studio-project-settings="${project}"]`;
      const toggle = '[data-studio-sidebar] button[title="Demo"]';
      await wait(`${toggle}[aria-expanded="true"]`);
      await wait(`${add}:enabled`);
      await wait("[data-studio-new-project]");
      if (git) {
        await b.click("[data-studio-new-project]");
      } else {
        await b.click("[data-command-menu-button]");
        await b.click('[data-command-row="New project…"]');
      }
      await wait("[data-coding-project-make]");
      await b.escape();
      await b.wait(`!document.querySelector('[data-coding-project-make]')`);
      for (const expanded of [false, true]) {
        await b.click(toggle);
        await wait(`${toggle}[aria-expanded="${expanded}"]`);
        for (const selector of [add, settings]) {
          await b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
        }
      }
      await wait("[data-studio-empty]");
      const separator = '[data-studio-sidebar] [role="separator"]';
      await dragDivider(b, separator, 365, 350);
      await b.wait(`document.querySelector('[data-studio-sidebar]').getBoundingClientRect().width > 300`);
      await b.click('[data-studio-edge="left"]');
      await wait("[data-studio-sidebar][hidden]");
      await b.click('[data-studio-edge="left"]');
      await wait("[data-studio-sidebar]:not([hidden])");
      assert.equal(
        await b.evaluate(`!!document.querySelector('[data-coding-start-composer],[data-worktrees-start]')`),
        false,
      );
      await b.click("[data-command-menu-button]");
      await wait('[data-command-row="New session"]');
      await b.click('[data-command-row="New session"]');
      await b.wait(`document.activeElement?.matches('${add}')`);
      async function startSession() {
        await b.wait(`document.querySelector('${add}')?.title === 'New session with worktree…'`);
        await b.click(add);
        await wait("[data-worktrees-start]");
        const click = async (label) => {
          const button = `Array.from(document.querySelectorAll('[data-worktrees-start] button')).find(e=>e.innerText.trim()===${JSON.stringify(label)} && !e.disabled)`;
          await b.wait(`!!${button}`);
          await b.evaluate(`${button}.click()`);
        };
        await click(git ? "Local" : "Use Local");
        await click("Start session");
        await b.wait(`!document.querySelector('[data-worktrees-start]')`);
      }
      await startSession();
      await wait("[data-studio-tab][aria-current]");
      await wait("[data-studio-session][aria-current]");
      const id = await b.evaluate(`document.querySelector('[data-studio-tab]').dataset.studioTab`);
      if (!git) {
        await b.click(`[data-studio-more="${id}"]`);
        await wait('[data-studio-action="uesyn.worktree-session.delete-session"]');
        assert.deepEqual(
          await b.evaluate(
            `Array.from(document.querySelectorAll('[data-studio-action]'),e=>e.dataset.studioAction)`,
          ),
          ["new", "rename", "move", "share", "settings", "archive", "uesyn.worktree-session.delete-session"],
        );
        await b.click('[data-studio-action="uesyn.worktree-session.delete-session"]');
        await wait("[data-delete-session]");
        await b.evaluate(
          `Array.from(document.querySelectorAll('[data-delete-session] button')).find(b=>b.innerText==='Cancel').click()`,
        );
        await b.wait(`!document.querySelector('[data-delete-session]')`);
      }
      if (git) {
        await b.wait(
          `document.querySelector('[data-studio-session][aria-current]')?.textContent.includes('main')`,
        );
        await wait("[data-studio] [data-message]");
        await b.type("[data-studio] [data-message]", "studio draft");
        await startSession();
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
      await wait("[data-explorer-mode]");
      await wait("[data-review-mode]");
      assert.equal(
        await b.evaluate(
          `!!document.querySelector('[data-studio-tool="pi.files.pane"],[data-studio-tool="pi.vcs.changes"],[data-studio-tool="uesyn.btw.pane"]')`,
        ),
        false,
      );
      assert.ok(
        await b.evaluate(
          `document.querySelector('[data-studio-area]').getBoundingClientRect().width > innerWidth / 2`,
        ),
      );
      await b.wait(`!document.querySelector('[data-studio-edge="right"]')`);
      await openLayout(b);
      if (git) {
        await chooseLayout(b, "center", "pi.debug.session-info");
        await chooseLayout(b, "below", "uesyn.threads.inbox");
        await closeLayout(b);
        const info = '[data-pane-tab="side:pi.debug.session-info"]';
        const chatTab = '[data-pane-tab="transcript"]';
        const rightButton = '[data-studio-edge="right"]';
        const inboxButton = '[data-studio-tool="uesyn.threads.inbox"]';
        const low = '[data-pane-body][data-pane="side:uesyn.threads.inbox"]';
        await wait(info);
        await b.click(info);
        await wait('[data-studio-view="pi.debug.session-info"]');
        await b.wait(`!document.querySelector('[data-message]').checkVisibility()`);
        const otherTab = `[data-studio-tab]:not([data-studio-tab="${id}"])`;
        await b.click(otherTab);
        await wait(otherTab + "[aria-current]");
        await b.wait(`document.querySelector('[data-message]')?.checkVisibility()`);
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await wait(info + "[data-active]");
        await b.click(chatTab);
        await b.wait(`document.querySelector('[data-message]').checkVisibility()`);
        await b.wait(
          `document.querySelector('[data-message]').textContent.includes('studio draft') || document.querySelector('[data-message]').value?.includes('studio draft')`,
        );
        await b.click(inboxButton);
        await wait(low);
        const full = await b.box(low);
        const area = await b.box("[data-studio-area]");
        assert.ok(full.height > area.height * 0.85);
        const upper = '[data-pane-body][data-pane="side:test.floating.launcher"]';
        await b.click('[data-studio-tool="test.floating.launcher"]');
        await wait(upper);
        assert.ok((await b.box(low)).y > (await b.box(upper)).y);
        assert.ok((await b.box(low)).height < full.height * 0.7);
        await b.click('[data-pane-close="side:test.floating.launcher"]');
        await b.wait(
          `document.querySelector('${low}')?.getBoundingClientRect().height>${full.height * 0.85}`,
        );
        await b.click(rightButton);
        await b.wait(`!document.querySelector('${low}')`);
        await b.click(rightButton);
        await wait(low);
        assert.equal(await b.evaluate(`!!document.querySelector('${upper}')`), false);
        await b.click('[data-studio-tool="test.floating.launcher"]');
        await wait(upper);
        // A tab dragged from the center joins a real lower-right group.
        const dest = await b.box(low);
        await b.drag(info, dest.x + dest.width / 2, dest.y + dest.height / 2);
        await b.wait(
          `document.querySelector('${info}')?.getBoundingClientRect().top===document.querySelector('[data-pane-tab="side:uesyn.threads.inbox"]').getBoundingClientRect().top`,
        );
        await b.click('[data-pane-close="side:pi.debug.session-info"]');
        await b.click('[data-pane-close="side:uesyn.threads.inbox"]');
        await b.wait(
          `document.querySelector('${upper}')?.getBoundingClientRect().height>${full.height * 0.85}`,
        );
        await b.click('[data-pane-close="side:test.floating.launcher"]');
        await openLayout(b);
        await b.click('[data-studio-assigned="uesyn.threads.inbox"] button');
        await b.click('[data-studio-assigned="pi.debug.session-info"] button');
      }
      await chooseLayout(b, "bottom", "uesyn.threads.inbox");
      await wait('[data-studio-assigned="uesyn.threads.inbox"] button');
      await chooseLayout(b, "right", "pi.debug.session-info");
      await wait('[data-studio-assigned="pi.debug.session-info"] button');
      if (!git) {
        assert.equal(
          await b.evaluate(`!!document.querySelector('[data-studio-tool^="uesyn.worktree-session."]')`),
          false,
        );
      }
      await closeLayout(b);
      const rightPanel = '[data-studio-edge="right"]';
      const bottomPanel = '[data-studio-edge="bottom"]';
      await b.wait(`!document.querySelector('${bottomPanel}')`);
      await b.wait(`!document.querySelector('${rightPanel}')`);
      assert.equal(await b.evaluate(`document.querySelector("[data-studio-terminal]").textContent.trim()`), "Terminal");
      await b.click('[data-studio-terminal]');
      await wait(bottomPanel + '[aria-expanded="true"]');
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-expanded="false"]:enabled');
      await b.click(bottomPanel);
      await wait('[data-pane-tab="side:pi.terminals.pane"]');
      assert.equal(
        await b.evaluate(`!!document.querySelector('[data-pane-tab="side:uesyn.threads.inbox"]')`),
        false,
      );
      await b.click('[data-studio-tool="uesyn.threads.inbox"]');
      await wait('[data-pane-tab="side:uesyn.threads.inbox"]');
      await b.click('[data-pane-tab="side:uesyn.threads.inbox"]');
      await wait('[data-studio-tool="uesyn.threads.inbox"][data-focused]');
      const inboxTab = await b.box('[data-pane-tab="side:uesyn.threads.inbox"]');
      assert.equal(inboxTab.y, (await b.box('[data-pane-tab="side:pi.terminals.pane"]')).y);
      await b.click('[data-studio-tool="uesyn.threads.inbox"]');
      await b.wait(`!document.querySelector('[data-pane-tab="side:uesyn.threads.inbox"]')`);
      await b.click('[data-pane-tab="side:pi.terminals.pane"]');
      await wait('[data-studio-terminal][data-focused]');
      await b.click('[data-studio-terminal]');
      await wait(bottomPanel + '[aria-expanded="false"]:enabled');
      await wait('[data-studio-terminal][aria-pressed="false"]');
      await b.click('[data-studio-terminal]');
      await wait('[data-studio-terminal][aria-pressed="true"]');
      await b.click('[data-pane-close="side:pi.terminals.pane"]');
      await b.wait(`!document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')`);
      await b.wait(`!document.querySelector('${bottomPanel}')`);
      await b.click('[data-studio-tool="test.floating.launcher"]');
      await wait(rightPanel + '[aria-expanded="true"]');
      await b.click('[data-studio-tool="pi.debug.session-info"]');
      await wait('[data-pane-tab="side:pi.debug.session-info"]');
      const infoTab = '[data-pane-tab="side:pi.debug.session-info"]';
      assert.equal((await b.box(infoTab)).y, (await b.box('[data-pane-tab="side:test.floating.launcher"]')).y);
      await b.click('[data-pane-close="side:pi.debug.session-info"]');
      await b.click('[data-pane-close="side:test.floating.launcher"]');
      await b.wait(`!document.querySelector('[data-pane-close]')`);
      await openLayout(b);
      await b.click('[data-studio-assigned="uesyn.threads.inbox"] button');
      await b.click('[data-studio-assigned="pi.debug.session-info"] button');
      await closeLayout(b);
      // Opening the launcher must not reuse the last active group, even when a
      // bottom-only layout has been folded.
      await b.click('[data-studio-terminal]');
      await wait(bottomPanel + '[aria-expanded="true"]');
      const launcherTool = '[data-studio-tool="test.floating.launcher"]';
      for (const folded of [false, true]) {
        if (folded) {
          await b.click(bottomPanel);
          await wait(bottomPanel + '[aria-expanded="false"]');
        }
        // An unassigned beside shortcut creates the missing right split
        // directly, without opening the launcher or disturbing Terminal.
        const shortcut = "uesyn.threads.inbox";
        const tool = `[data-studio-tool="${shortcut}"]`;
        await b.click(tool);
        await wait(tool + "[data-focused]");
        const chat = await b.box('[data-pane-tab="transcript"]');
        const tab = await b.box(`[data-pane-tab="side:${shortcut}"]`);
        assert.ok(tab.x > chat.x && tab.y === chat.y);
        assert.equal(
          await b.evaluate(`!!document.querySelector('[data-pane-tab="side:test.floating.launcher"]')`),
          false,
        );
        await wait(bottomPanel + `[aria-expanded="${!folded}"]`);
        await b.click(tool);
        await b.wait(`!document.querySelector('${rightPanel}')`);
        await b.click(launcherTool);
        await wait(rightPanel + '[aria-expanded="true"]');
        await wait(launcherTool + "[data-focused]");
        await b.wait(
          `document.activeElement?.closest('[data-pane-body]')?.dataset.pane === 'side:test.floating.launcher'`,
        );
        assert.equal(
          await b.evaluate(`document.querySelector('${bottomPanel}').getAttribute('aria-expanded')`),
          String(!folded),
        );
        const chatBox = await b.box('[data-pane-tab="transcript"]');
        const launcherBox = await b.box('[data-pane-tab="side:test.floating.launcher"]');
        assert.ok(launcherBox.x > chatBox.x && launcherBox.y === chatBox.y);
        await b.click(launcherTool);
        await b.wait(`!document.querySelector('${rightPanel}')`);
      }
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-expanded="true"]');
      await wait('[data-studio-terminal][data-focused]');
      await b.click('[data-pane-close="side:pi.terminals.pane"]');
      await b.wait(`!document.querySelector('${bottomPanel}')`);
      await b.click('[data-studio-tool="test.floating.launcher"]');
      await wait('[data-studio-area="side:test.floating.launcher"]');
      await b.click('[data-studio-terminal]');
      await wait('[data-studio-view="test.floating.launcher"]');
      await wait('[data-studio-area="side:pi.terminals.pane"]');
      // A panel is the whole split, not its default tab. Verify actual
      // geometry and preserved tab nodes, not just the button indicators.
      const inbox = '[data-studio-tool="uesyn.threads.inbox"]';
      const body = (key) => `[data-pane-body][data-pane="${key}"]`;
      const shown = (key, visible) =>
        b.wait(
          `document.querySelector('${body(key)}')?.checkVisibility() === true ? ${visible} : ${!visible}`,
        );
      const chat = "transcript",
        inboxPane = "side:uesyn.threads.inbox",
        term = "side:pi.terminals.pane";
      await wait(rightPanel + '[aria-expanded="true"]');
      await b.click(inbox);
      await shown(inboxPane, true);
      const before = await b.box(body(chat));
      const originalTabs = await b.evaluate(
        `Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`,
      );
      assert.ok(originalTabs.includes("side:test.floating.launcher") && originalTabs.includes(inboxPane));
      await b.click(rightPanel);
      await wait(rightPanel + '[aria-expanded="false"]');
      await shown(inboxPane, false);
      await shown(term, true);
      assert.ok((await b.box(body(chat))).width > before.width + 50);
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-expanded="false"]');
      await shown(term, false);
      assert.ok((await b.box(body(chat))).height > before.height + 50);
      await b.click(rightPanel);
      await shown(inboxPane, true);
      await shown(term, false);
      if (git) {
        // The native zoom temporarily removes every split divider.
        await b.click('[data-pane-tab="transcript"]');
        for (const zoomed of [true, false]) {
          await b.click("[data-command-menu-button]");
          await wait('[data-command-row="Zoom the pane"]');
          await b.click('[data-command-row="Zoom the pane"]');
          await b.wait(`!!document.querySelector('[data-zoomed]') === ${zoomed}`);
        }
        await shown(inboxPane, true);
        await shown(term, false);
      }
      await b.click(bottomPanel);
      await shown(term, true);
      assert.deepEqual(await b.box(body(chat)), before);
      // Repeated panel presses never add or remove a native tab.
      for (const button of [rightPanel, bottomPanel, rightPanel, bottomPanel]) await b.click(button);
      await shown(inboxPane, true);
      await shown(term, true);
      assert.deepEqual(
        await b.evaluate(`Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`),
        originalTabs,
      );
      await b.click(rightPanel);
      await shown(inboxPane, false);
      await b.click(inbox);
      await shown(inboxPane, true);
      await wait(rightPanel + '[aria-expanded="true"]');
      if (git) {
        // Move the launcher below Chat. The right panel now contains only Threads,
        // and the bottom panel must fold both the launcher and Terminals together.
        const zone = await b.box(body(term));
        const launcherTab = '[data-pane-tab="side:test.floating.launcher"]';
        const termTab = '[data-pane-tab="side:pi.terminals.pane"]';
        await b.drag(launcherTab, zone.x + zone.width / 2, zone.y + zone.height / 2);
        await b.wait(
          `document.querySelector('${launcherTab}')?.getBoundingClientRect().top === document.querySelector('${termTab}')?.getBoundingClientRect().top`,
        );
        await b.click(bottomPanel);
        await shown(inboxPane, true);
        for (const tab of [launcherTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility() !== true`);
        await b.click(rightPanel);
        await shown(inboxPane, false);
        await b.click(bottomPanel);
        for (const tab of [launcherTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility()`);
        await b.click(rightPanel);
        await shown(inboxPane, true);
        // The launcher is a singleton. Closing the last right tab must not let
        // the right control reopen or move the bottom group's launcher.
        await b.click('[data-pane-tab="side:uesyn.threads.inbox"]');
        await wait(inbox + "[data-focused]");
        await b.click(inbox);
        await b.wait(`!document.querySelector('${rightPanel}')`);
        await wait(bottomPanel + '[aria-expanded="true"]');
        await wait(launcherTab);
        await b.click(`[data-studio-close]:not([data-studio-close="${id}"])`);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 1`);
      }
      await openLayout(b);
      await wait("[data-studio-layout]");
      await b.click("[data-studio-disclosure=shortcuts]");
      await b.click('[aria-label="Move down: Open Files"]');
      await b.wait(
        `document.querySelectorAll('[data-studio-tool]')[1]?.dataset.studioTool === 'test.floating.launcher'`,
      );
      assert.deepEqual(page.server.pageErrors, []);
      await closeLayout(b);
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-expanded="false"]');
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
      );
      // Simulate the owner choosing Studio in Preferences.
      await db.setDefaultApp({ app: "uesyn.studio.app" }, ctx);
      await page.open("/");
      await b.wait(`document.querySelector('[data-studio-sidebar]').getBoundingClientRect().width > 300`);
      await wait(`[data-studio-tab="${id}"][aria-current]`);
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
      );
      if (git) {
        await startSession();
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 2`);
        const other = await b.evaluate(
          `document.querySelector('[data-studio-tab][aria-current]').dataset.studioTab`,
        );
        await b.wait(`!document.querySelector('${bottomPanel}')`);
        await b.click('[data-studio-terminal]');
        await wait(bottomPanel + '[aria-expanded="true"]');
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
        );
        // Switch back and forth to verify both independent saved states.
        await b.click(`[data-studio-tab="${other}"]`);
        await wait(`[data-studio-tab="${other}"][aria-current]`);
        await wait(bottomPanel + '[aria-expanded="true"]');
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
        );
        await b.size(PHONE);
        await wait("[data-studio][data-phone]");
        await b.size(DESKTOP);
        await wait("[data-studio]:not([data-phone])");
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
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
      await b.click('[data-studio-sheet="sessions"]');
      await b.click(`[data-studio-close="${id}"]`);
      await wait("[data-studio-empty]");
      assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tab]')`), false);
      await b.click(`[data-studio-session="${id}"]`);
      await wait(`[data-studio-tab="${id}"][aria-current]`);
      if (git) {
        await db.setOpensWith(
          { workspace: project, opensWith: { kind: "app", app: "uesyn.studio.app" } },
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

test(
  "Readers can use panels but not send or create sessions",
  { skip: BROWSER_SKIP, timeout: 85000 },
  async (t) => {
    let project, session, pi;
    const page = await openPage(
      {
        plugins: [root, TEST_MODEL_PROVIDER],
        viewport: DESKTOP,
        as: async (server, ctx) => {
          const db = await thingsStore(server.host, ctx);
          pi = db.pi;
          const by = await owner(server, ctx);
          const provider = await testModelProvider(server, { workspace: db.pi, by, script: ["ok"] }, ctx);
          project = await db.makeWorkspace(
            {
              workspace: db.pi,
              kind: Project.name,
              name: "Viewer test",
              input: { folder: server.home, model: { provider, model: "faux-1", thinking: "off" } },
              by: { kind: "person", person: by.person },
            },
            ctx,
          );
          session = await db.makeWorkspace(
            {
              workspace: project,
              kind: SessionWorkspace.name,
              name: "Read check",
              input: {},
              by: { kind: "person", person: by.person },
            },
            ctx,
          );
          return person(server, { name: "Reader", in: [project], role: "viewer" }, ctx);
        },
      },
      ctx,
    );
    t.after(() => page.close(ctx));
    const b = page.browser;
    await page.open(`/w/${pi}/${project}${app}`);
    await b.wait(`!!document.querySelector('[data-studio-session="${session}"]')`);
    await b.click(`[data-studio-session="${session}"]`);
    await b.wait(`!!document.querySelector('[data-studio-area] [data-main-foot]')`);
    await b.click('[data-studio-tool="pi.debug.session-info"]');
    await b.wait(`!!document.querySelector('[data-studio-view="pi.debug.session-info"]')`);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-message]')`), false);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-add]')`), false);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-new-project]')`), false);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-global-settings]')`), false);
    await b.wait(`!!document.querySelector('[data-studio-project-settings="${project}"]')`);
    await b.click(`[data-studio-more="${session}"]`);
    await b.wait(`!!document.querySelector('[data-studio-action="settings"]')`);
    assert.deepEqual(
      await b.evaluate(
        `Array.from(document.querySelectorAll('[data-studio-action]'),e=>e.dataset.studioAction)`,
      ),
      ["settings"],
    );
    const db = await thingsStore(page.server.host, ctx);
    await db.unsetRole({ workspace: project, party: { kind: "person", person: page.as.person } }, ctx);
    await b.wait(`!document.querySelector('[data-studio-area]')`);
    await b.wait(`!document.querySelector('[data-studio-session="${session}"]')`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

for (const archived of [false, true]) test(
  `Phone project + creates a worktree and deletes ${archived ? "an archive with Git cleanup" : "only the session"}`,
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const page = await openPage(
      { plugins: [process.env.STUDIO_SUITE || root, TEST_MODEL_PROVIDER], viewport: PHONE, as: owner },
      ctx,
    );
    t.after(() => page.close(ctx));
    const { browser: b, server } = page;
    const folder = resolve(server.home, "demo");
    mkdirSync(folder);
    const git = fixtureGit(folder);
    git("init", "-qb", "main");
    git("commit", "--allow-empty", "-qm", "initial");
    const db = await thingsStore(server.host, ctx);
    const provider = await testModelProvider(
      server,
      { workspace: db.pi, by: page.as, script: ["reply"] },
      ctx,
    );
    const project = await db.makeWorkspace(
      {
        workspace: db.pi,
        kind: Project.name,
        name: "Demo",
        input: { folder, model: { provider, model: "faux-1", thinking: "off" } },
        by: { kind: "person", person: page.as.person },
      },
      ctx,
    );
    await page.open(`/w/${db.pi}/${project}${app}`);
    await b.click(`[data-studio-add="${project}"]`);
    await b.wait(`!!document.querySelector('[data-start-branch]')?.value`);
    const branch = await b.evaluate(`document.querySelector('[data-start-branch]').value`);
    const start = `Array.from(document.querySelectorAll('[data-worktrees-start] button')).find(e=>e.innerText.trim()==='Start session' && !e.disabled)`;
    await b.wait(`!!${start}`);
    await b.evaluate(`${start}.click()`);
    await b.wait(`!!document.querySelector('[data-studio-tab][aria-current]')`);
    assert.equal(git("branch", "--show-current"), "main");
    const worktrees = () => git("worktree", "list", "--porcelain");
    assert.ok(worktrees().includes(`branch refs/heads/${branch}`));
    const id = await b.evaluate(
      `document.querySelector('[data-studio-tab][aria-current]').dataset.studioTab`,
    );
    await b.click("[data-studio-toggle]");
    await b.click(`[data-studio-more="${id}"]`);
    if (archived) {
      await b.click('[data-studio-action="archive"]');
      await b.wait(`!document.querySelector('[data-studio-tab="${id}"]')`);
      await b.click("[data-studio-archive]");
      await b.click(`[data-studio-delete-archived="${id}"]`);
    } else {
      await b.click('[data-studio-action="uesyn.worktree-session.delete-session"]');
    }
    await b.wait(`!!document.querySelector('[data-delete-tree]')`);
    await b.wait(`document.querySelector('[data-delete-confirm]')?.innerText === 'Delete session only'`);
    if (archived) {
      await b.click("[data-delete-tree]");
      await b.click("[data-delete-branch]");
      await b.wait("document.body.innerText.includes('The session, worktree and merged branch will be deleted.')");
    }
    await b.click("[data-delete-confirm]");
    await b.wait(`!document.querySelector('[data-delete-session],[data-studio-tab="${id}"]')`);
    assert.equal(await db.workspace(id, ctx), undefined);
    assert.equal(worktrees().includes(`branch refs/heads/${branch}`), !archived);
    assert.equal(!!git("branch", "--list", branch).trim(), !archived);
    assert.deepEqual(server.pageErrors, []);
  },
);
