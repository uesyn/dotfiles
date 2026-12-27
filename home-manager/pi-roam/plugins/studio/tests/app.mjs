import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { execFileSync } from "node:child_process";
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
import { openMethods, setMethod } from "./fixtures/settings.mjs";

import { studioRoot as root } from "./fixtures/studio.mjs";
const app = "?app=local.studio.app";
test(
  "project terminal opens once in the project folder",
  { skip: BROWSER_SKIP, timeout: 60000 },
  async (t) => {
    const plugins = [root, TEST_MODEL_PROVIDER];
    const worktrees = process.env.STUDIO_WORKTREE_SESSION;
    if (worktrees) plugins.push(resolve(worktrees), resolve(import.meta.dirname, "../../studio-worktree-session"));
    const page = await openPage({ plugins, viewport: DESKTOP, as: owner }, ctx);
    t.after(() => page.close(ctx));
    const b = page.browser;
    const db = await thingsStore(page.server.host, ctx);
    const provider = await testModelProvider(page.server, { workspace: db.pi, by: page.as, script: [] }, ctx);
    const folder = resolve(page.server.home, "project folder");
    mkdirSync(folder);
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
    if (worktrees) {
      await b.wait(`!!document.querySelector('[data-studio-project-terminal="${project}"]')`);
      await openMethods(b, db, project);
      await setMethod(b, "[data-studio-method]", "local.worktree-session.new-session");
      await page.open(`/w/${db.pi}/${project}${app}`);
      await b.wait(`document.querySelector('[data-studio-add="${project}"]')?.title === 'New session with worktree…'`);
    }
    const button = `[data-studio-project-terminal="${project}"]`;
    await b.wait(
      `!!document.querySelector('[data-studio-add="${project}"] + ${button} + [data-studio-project-settings="${project}"]')`,
    );
    await b.click(button);
    await b.wait(`!!document.querySelector('[data-terminal]')`);
    await b.wait(`document.querySelector('[data-terminals-where]')?.title.includes("project folder")`);
    const id = await b.evaluate(`document.querySelector('[data-terminal]').dataset.terminal`);
    await b.click(button);
    await b.wait(
      `document.querySelectorAll('[data-studio-tab]').length === 2 && !!document.querySelector('[data-terminal]:not([data-terminal="${id}"])')`,
    );
    await b.click("[data-studio-tab]:not([aria-current])");
    await b.wait(`!!document.querySelector('[data-terminal="${id}"]')`);
    assert.equal(await b.evaluate(`document.querySelectorAll('[data-terminals-item]').length`), 1);
  },
);

for (const withWorktrees of [false, true]) {
  test(
    `Studio session list and native panes (Worktrees: ${withWorktrees})`,
    {
      skip: BROWSER_SKIP || (withWorktrees && !process.env.STUDIO_WORKTREE_SESSION),
      timeout: 160000,
    },
    async (t) => {
      const plugins = [root, TEST_MODEL_PROVIDER];
      if (withWorktrees)
        plugins.push(
          resolve(process.env.STUDIO_WORKTREE_SESSION),
          resolve(import.meta.dirname, "../../studio-worktree-session"),
        );
      const threads = withWorktrees && process.env.STUDIO_THREADS;
      if (threads) plugins.push(resolve(threads));
      const page = await openPage({ plugins, viewport: DESKTOP, as: owner }, ctx);
      t.after(() => page.close(ctx));
      const b = page.browser;
      const db = await thingsStore(page.server.host, ctx);
      const provider = await testModelProvider(
        page.server,
        { workspace: db.pi, by: page.as, script: ["reply"] },
        ctx,
      );
      if (!withWorktrees) execFileSync("git", ["init", "-b", "main"], { cwd: page.server.home });
      for (let i = 0; i < 32; i++) writeFileSync(resolve(page.server.home, `source-${i}.txt`), "example");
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
      if (withWorktrees) {
        // Studio must respect the owner's choice of another Start app.
        await db.setDefaultApp({ app: "pi.coding.app" }, ctx);
        await page.open("/");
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
        await openMethods(b, db, project);
        await setMethod(b, "[data-studio-method]", "local.worktree-session.new-session");
        await page.open(`/w/${db.pi}/${project}${app}`);
        await b.wait(`document.querySelector('${add}')?.title === 'New session with worktree…'`);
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
      if (withWorktrees) {
        await b.click(`[data-studio-more="${id}"]`);
        await wait('[data-studio-action="local.worktree-session.delete-session"]');
        await wait('[data-studio-action="delete"]');
        await b.click('[data-studio-action="local.worktree-session.delete-session"]');
        await wait("[data-delete-session]");
        await b.evaluate(
          `Array.from(document.querySelectorAll('[data-delete-session] button')).find(b=>b.innerText==='Cancel').click()`,
        );
        await b.wait(`!document.querySelector('[data-delete-session]')`);

        // The adapter is separate from the plugin that owns both rail actions.
        const back = () => page.open(`/w/${db.pi}/${project}/${id}${app}`);
        const set = (selector, value) => setMethod(b, selector, value);
        await openMethods(b, db);
        await set('[data-studio-default="create"]', "local.worktree-session.new-session");
        await set('[data-studio-default="delete"]', "local.worktree-session.delete-session");
        const method = `document.querySelector('${add}')?.title`;
        await back();
        await b.wait(`${method} === 'New session with worktree…'`);
        await openMethods(b, db, project);
        await set("[data-studio-method]", "");
        await back();
        await b.wait(`${method} === 'New session'`);
        await openMethods(b, db, project);
        await set("[data-studio-method]", ":inherit");
        await back();
        await b.wait(`${method} === 'New session with worktree…'`);
        await b.click(add);
        await wait("[data-worktrees-start]");
        await b.call("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await b.call("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await b.wait(`!document.querySelector('[data-worktrees-start]')`);
        await openMethods(b, db, project);
        await set("[data-studio-method]", "");
        await set("[data-studio-project-delete]", "");
        await back();
        await b.click(`[data-studio-more="${id}"]`);
        await wait('[data-studio-action="delete"]');
        await b.click(`[data-studio-more="${id}"]`);
        await openMethods(b, db, project);
        await set("[data-studio-project-delete]", ":inherit");
        await back();
        await b.wait(`${method} === 'New session'`);
        await b.click(`[data-studio-more="${id}"]`);
        await wait('[data-studio-action="local.worktree-session.delete-session"]');
        assert.deepEqual(
          await b.evaluate(
            `Array.from(document.querySelectorAll('[data-studio-action]'),e=>e.dataset.studioAction)`,
          ),
          ["rename", "move", "share", "settings", "archive", "local.worktree-session.delete-session"],
        );
        await b.click('[data-studio-action="local.worktree-session.delete-session"]');
        await wait("[data-delete-session]");
        await b.evaluate(
          `Array.from(document.querySelectorAll('[data-delete-session] button')).find(b=>b.innerText==='Cancel').click()`,
        );
        await b.wait(`!document.querySelector('[data-delete-session]')`);
      }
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
      await wait('[data-studio-tool="pi.files.pane"]');
      assert.ok(
        await b.evaluate(
          `document.querySelector('[data-studio-area]').getBoundingClientRect().width > innerWidth / 2`,
        ),
      );
      const lower = '[data-studio-lower="pi.files.pane"]';
      const handle = lower + ' [role="separator"]';
      const lowerBody = "[data-studio-lower-body]";
      const customize = '[aria-label="Customize layout"]';
      const choose = async (label, value) =>
        b.evaluate(
          `(()=>{ const s=document.querySelector('select[aria-label="${label}"]'); s.value='${value}';s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
        );
      await wait(lower + ' [data-files-entry="source-0.txt"]');
      await wait('[data-studio-edge="right"]:disabled');
      const original = await b.box(lower);
      await b.drag(handle, 155, original.y - 100);
      await b.wait(
        `document.querySelector('${lower}').getBoundingClientRect().height > ${original.height + 50}`,
      );
      await b.wait(
        `document.querySelector('${lowerBody}').scrollHeight>document.querySelector('${lowerBody}').clientHeight`,
      );
      await b.evaluate(`document.querySelector('${lowerBody}').scrollTop=120`);
      await b.click(lower + " button[aria-expanded]");
      await wait(lowerBody + "[hidden]");
      await b.click('[data-studio-tool="pi.files.pane"]');
      await wait(lowerBody + ":not([hidden])");
      assert.ok(await b.evaluate(`document.querySelector('${lowerBody}').scrollTop>0`));
      await b.evaluate(`document.querySelector('${lowerBody}').scrollTop=0`);
      await b.click('[data-studio-lower] [data-files-entry="source-0.txt"]');
      await wait("[data-pane-close]");
      await wait(lower);
      await b.click("[data-pane-close]");
      await b.wait(`!document.querySelector('[data-pane-close]')`);
      await b.click(customize);
      if (!withWorktrees) {
        await choose("Add tab: Center", "pi.debug.session-info");
        await choose("Add tab: Lower right", "pi.vcs.changes");
        await b.click(customize);
        const info = '[data-pane-tab="side:pi.debug.session-info"]';
        const chatTab = '[data-pane-tab="transcript"]';
        const rightButton = '[data-studio-edge="right"]';
        const changesButton = '[data-studio-tool="pi.vcs.changes"]';
        const low = '[data-pane-body][data-pane="side:pi.vcs.changes"]';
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
        await choose("Filer", "");
        await b.click(changesButton);
        await wait(low);
        const full = await b.box(low);
        const area = await b.box("[data-studio-area]");
        assert.ok(full.height > area.height * 0.85);
        const upper = '[data-pane-body][data-pane="side:pi.files.pane"]';
        await b.click('[data-studio-tool="pi.files.pane"]');
        await wait(upper);
        assert.ok((await b.box(low)).y > (await b.box(upper)).y);
        assert.ok((await b.box(low)).height < full.height * 0.7);
        await b.click('[data-pane-close="side:pi.files.pane"]');
        await b.wait(
          `document.querySelector('${low}')?.getBoundingClientRect().height>${full.height * 0.85}`,
        );
        await b.click(rightButton);
        await b.wait(`!document.querySelector('${low}')`);
        await b.click(rightButton);
        await wait(low);
        assert.equal(await b.evaluate(`!!document.querySelector('${upper}')`), false);
        await b.click('[data-studio-tool="pi.files.pane"]');
        await wait(upper);
        // A tab dragged from the center joins a real lower-right group.
        const dest = await b.box(low);
        await b.drag(info, dest.x + dest.width / 2, dest.y + dest.height / 2);
        await b.wait(
          `document.querySelector('${info}')?.getBoundingClientRect().top===document.querySelector('[data-pane-tab="side:pi.vcs.changes"]').getBoundingClientRect().top`,
        );
        await b.click('[data-pane-close="side:pi.debug.session-info"]');
        await b.click('[data-pane-close="side:pi.vcs.changes"]');
        await b.wait(
          `document.querySelector('${upper}')?.getBoundingClientRect().height>${full.height * 0.85}`,
        );
        await b.click('[data-pane-close="side:pi.files.pane"]');
        await b.click(customize);
        await b.click('[data-studio-assigned="pi.vcs.changes"] button');
        await b.click('[data-studio-assigned="pi.debug.session-info"] button');
      }
      await choose("Filer", "pi.vcs.changes");
      await wait('[data-studio-lower="pi.vcs.changes"]');
      await choose("Filer", "");
      await b.wait(`!document.querySelector('[data-studio-lower]')`);
      await choose("Add tab: Bottom panel", "pi.vcs.changes");
      await wait('[data-studio-assigned="pi.vcs.changes"] button');
      await choose("Add tab: Upper right", "pi.debug.session-info");
      await wait('[data-studio-assigned="pi.debug.session-info"] button');
      if (withWorktrees) {
        assert.equal(
          await b.evaluate(`!!document.querySelector('[data-studio-tool^="local.worktree-session."]')`),
          false,
        );
      }
      await b.click(customize);
      const rightPanel = '[data-studio-edge="right"]';
      const bottomPanel = '[data-studio-edge="bottom"]';
      await wait(bottomPanel + ":disabled");
      await wait(rightPanel + ":disabled");
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait(bottomPanel + '[aria-pressed="true"]');
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-pressed="false"]:enabled');
      await b.click(bottomPanel);
      await wait('[data-pane-tab="side:pi.terminals.pane"]');
      assert.equal(
        await b.evaluate(`!!document.querySelector('[data-pane-tab="side:pi.vcs.changes"]')`),
        false,
      );
      await b.click('[data-studio-tool="pi.vcs.changes"]');
      await wait('[data-pane-tab="side:pi.vcs.changes"]');
      await b.click('[data-pane-tab="side:pi.vcs.changes"]');
      await wait('[data-studio-tool="pi.vcs.changes"][data-focused]');
      const changed = await b.box('[data-pane-tab="side:pi.vcs.changes"]');
      assert.equal(changed.y, (await b.box('[data-pane-tab="side:pi.terminals.pane"]')).y);
      await b.click('[data-studio-tool="pi.vcs.changes"]');
      await b.wait(`!document.querySelector('[data-pane-tab="side:pi.vcs.changes"]')`);
      await b.click('[data-pane-tab="side:pi.terminals.pane"]');
      await wait('[data-studio-tool="pi.terminals.pane"][data-focused]');
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await b.wait(`!document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')`);
      await wait(bottomPanel + ":disabled");
      await b.click('[data-studio-tool="pi.files.pane"]');
      await wait(rightPanel + '[aria-pressed="true"]');
      await b.click('[data-studio-tool="pi.debug.session-info"]');
      await wait('[data-pane-tab="side:pi.debug.session-info"]');
      const infoTab = '[data-pane-tab="side:pi.debug.session-info"]';
      assert.equal((await b.box(infoTab)).y, (await b.box('[data-pane-tab="side:pi.files.pane"]')).y);
      await b.click('[data-pane-close="side:pi.debug.session-info"]');
      await b.click('[data-pane-close="side:pi.files.pane"]');
      await b.wait(`!document.querySelector('[data-pane-close]')`);
      await b.click(customize);
      await b.click('[data-studio-assigned="pi.vcs.changes"] button');
      await b.click('[data-studio-assigned="pi.debug.session-info"] button');
      await b.click(customize);
      // Opening Files must not reuse the last active group, even when a
      // bottom-only layout has been folded.
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait(bottomPanel + '[aria-pressed="true"]');
      const fileTool = '[data-studio-tool="pi.files.pane"]';
      for (const folded of [false, true]) {
        if (folded) {
          await b.click(bottomPanel);
          await wait(bottomPanel + '[aria-pressed="false"]');
        }
        // An unassigned beside shortcut creates the missing right split
        // directly, without opening Files or disturbing Terminal.
        const shortcut = threads ? "local.threads.inbox" : "pi.vcs.changes";
        const tool = `[data-studio-tool="${shortcut}"]`;
        await b.click(tool);
        await wait(tool + "[data-focused]");
        const chat = await b.box('[data-pane-tab="transcript"]');
        const tab = await b.box(`[data-pane-tab="side:${shortcut}"]`);
        assert.ok(tab.x > chat.x && tab.y === chat.y);
        assert.equal(
          await b.evaluate(`!!document.querySelector('[data-pane-tab="side:pi.files.pane"]')`),
          false,
        );
        await wait(bottomPanel + `[aria-pressed="${!folded}"]`);
        await b.click(tool);
        await wait(rightPanel + '[aria-pressed="false"]:disabled');
        await b.click(fileTool);
        await wait(rightPanel + '[aria-pressed="true"]');
        await wait(fileTool + "[data-focused]");
        await b.wait(
          `document.activeElement?.closest('[data-pane-body]')?.dataset.pane === 'side:pi.files.pane'`,
        );
        assert.equal(
          await b.evaluate(`document.querySelector('${bottomPanel}').getAttribute('aria-pressed')`),
          String(!folded),
        );
        const chatBox = await b.box('[data-pane-tab="transcript"]');
        const filesBox = await b.box('[data-pane-tab="side:pi.files.pane"]');
        assert.ok(filesBox.x > chatBox.x && filesBox.y === chatBox.y);
        await b.click(fileTool);
        await wait(rightPanel + '[aria-pressed="false"]:disabled');
      }
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-pressed="true"]');
      await wait('[data-studio-tool="pi.terminals.pane"][data-focused]');
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait(bottomPanel + '[aria-pressed="false"]:disabled');
      await b.click('[data-studio-tool="pi.files.pane"]');
      await wait('[data-studio-area="side:pi.files.pane"]');
      await b.click('[data-studio-tool="pi.terminals.pane"]');
      await wait('[data-studio-view="pi.files.pane"]');
      await wait('[data-studio-area="side:pi.terminals.pane"]');
      // A panel is the whole split, not its default tab. Verify actual
      // geometry and preserved tab nodes, not just the button indicators.
      const changes = '[data-studio-tool="pi.vcs.changes"]';
      const body = (key) => `[data-pane-body][data-pane="${key}"]`;
      const shown = (key, visible) =>
        b.wait(
          `document.querySelector('${body(key)}')?.checkVisibility() === true ? ${visible} : ${!visible}`,
        );
      const chat = "transcript",
        review = "side:pi.vcs.changes",
        term = "side:pi.terminals.pane";
      await wait(rightPanel + '[aria-pressed="true"]');
      await b.click(changes);
      await shown(review, true);
      const before = await b.box(body(chat));
      const originalTabs = await b.evaluate(
        `Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`,
      );
      assert.ok(originalTabs.includes("side:pi.files.pane") && originalTabs.includes(review));
      await b.click(rightPanel);
      await wait(rightPanel + '[aria-pressed="false"]');
      await shown(review, false);
      await shown(term, true);
      assert.ok((await b.box(body(chat))).width > before.width + 50);
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-pressed="false"]');
      await shown(term, false);
      assert.ok((await b.box(body(chat))).height > before.height + 50);
      await b.click(rightPanel);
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
      await b.click(bottomPanel);
      await shown(term, true);
      assert.deepEqual(await b.box(body(chat)), before);
      // Repeated panel presses never add or remove a native tab.
      for (const button of [rightPanel, bottomPanel, rightPanel, bottomPanel]) await b.click(button);
      await shown(review, true);
      await shown(term, true);
      assert.deepEqual(
        await b.evaluate(`Array.from(document.querySelectorAll('[data-pane-tab]'),e=>e.dataset.paneTab)`),
        originalTabs,
      );
      await b.click(rightPanel);
      await shown(review, false);
      await b.click(changes);
      await shown(review, true);
      await wait(rightPanel + '[aria-pressed="true"]');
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
        await b.click(bottomPanel);
        await shown(review, true);
        for (const tab of [fileTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility() !== true`);
        await b.click(rightPanel);
        await shown(review, false);
        await b.click(bottomPanel);
        for (const tab of [fileTab, termTab])
          await b.wait(`document.querySelector('${tab}')?.checkVisibility()`);
        await b.click(rightPanel);
        await shown(review, true);
        // Files is a singleton. Closing the last right tab must not let
        // the right control reopen or move the bottom group's Files.
        await b.click('[data-pane-tab="side:pi.vcs.changes"]');
        await wait(changes + "[data-focused]");
        await b.click(changes);
        await wait(rightPanel + '[aria-pressed="false"]:disabled');
        await wait(bottomPanel + '[aria-pressed="true"]');
        await wait(fileTab);
        await b.click(`[data-studio-close]:not([data-studio-close="${id}"])`);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 1`);
      }
      await b.click('[aria-label="Customize layout"]');
      await wait("[popover]:popover-open");
      await b.click("[popover]:popover-open summary");
      await b.click('[aria-label="↓ Files"]');
      await b.wait(
        `document.querySelectorAll('[data-studio-tool]')[1]?.dataset.studioTool === 'pi.files.pane'`,
      );
      assert.deepEqual(page.server.pageErrors, []);
      await b.click('[aria-label="Customize layout"]');
      await b.click(bottomPanel);
      await wait(bottomPanel + '[aria-pressed="false"]');
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
      );
      // Simulate the owner choosing Studio in Preferences.
      await db.setDefaultApp({ app: "local.studio.app" }, ctx);
      await page.open("/");
      await b.wait(`document.querySelector('[data-studio-sidebar]').getBoundingClientRect().width > 300`);
      await wait(`[data-studio-tab="${id}"][aria-current]`);
      await b.wait(
        `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
      );
      assert.equal(await b.evaluate(`document.querySelector('select[aria-label="Filer"]').value`), "");
      if (!withWorktrees) {
        await b.click(add);
        await b.wait(`document.querySelectorAll('[data-studio-tab]').length === 2`);
        const other = await b.evaluate(
          `document.querySelector('[data-studio-tab][aria-current]').dataset.studioTab`,
        );
        await wait(bottomPanel + ":disabled");
        await b.click('[data-studio-tool="pi.terminals.pane"]');
        await wait(bottomPanel + '[aria-pressed="true"]');
        await b.click(`[data-studio-tab="${id}"]`);
        await wait(`[data-studio-tab="${id}"][aria-current]`);
        await b.wait(
          `document.querySelector('[data-pane-tab="side:pi.terminals.pane"]')?.checkVisibility() !== true`,
        );
        // Switch back and forth to verify both independent saved states.
        await b.click(`[data-studio-tab="${other}"]`);
        await wait(`[data-studio-tab="${other}"][aria-current]`);
        await wait(bottomPanel + '[aria-pressed="true"]');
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

test(
  "Readers can use panels but not send or create sessions",
  { skip: BROWSER_SKIP, timeout: 85000 },
  async (t) => {
    let project, session, archived, pi;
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
          archived = await db.makeWorkspace(
            {
              workspace: project,
              kind: SessionWorkspace.name,
              name: "Past work",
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
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-add],[data-studio-project-terminal]')`), false);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-global-settings]')`), false);
    await b.wait(`!!document.querySelector('[data-studio-project-settings="${project}"]')`);
    const db = await thingsStore(page.server.host, ctx);
    await db.setArchived({ parent: project, workspace: archived, archived: true }, ctx);
    await b.click("[data-studio-archive]");
    await b.wait(`document.querySelector('[data-studio-archived="${archived}"]')?.checkVisibility()`);
    await b.wait(
      `document.querySelector('[data-studio-archived]').closest('ul').parentElement.innerText.includes('Viewer test')`,
    );
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-archived] button')`), false);
    await b.click("[data-studio-regular]");
    await b.click(`[data-studio-more="${session}"]`);
    await b.wait(`!!document.querySelector('[data-studio-action="settings"]')`);
    assert.deepEqual(
      await b.evaluate(
        `Array.from(document.querySelectorAll('[data-studio-action]'),e=>e.dataset.studioAction)`,
      ),
      ["settings"],
    );
    await db.unsetRole({ workspace: project, party: { kind: "person", person: page.as.person } }, ctx);
    await b.wait(`!document.querySelector('[data-studio-area]')`);
    await b.wait(`!document.querySelector('[data-studio-session="${session}"]')`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);
