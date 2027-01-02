import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { PersonalSettings } from "../defaults.ts";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { Things, makeThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  BROWSER_SKIP,
  callAnswer,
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
import { subset } from "../../../tests/review.mjs";
import { companions, studioRoot } from "./fixtures/studio.mjs";

async function workspace(t, script, ownServer, plugins = [], viewport = DESKTOP, studio = studioRoot) {
  const page = await openPage(
    {
      plugins: [studio, TEST_MODEL_PROVIDER, ...plugins],
      viewport,
      as: owner,
      ownServer,
    },
    ctx,
  );
  t.after(() => page.close(ctx));
  const b = page.browser;
  const db = await thingsStore(page.server.host, ctx);
  const provider = await testModelProvider(page.server, { workspace: db.pi, by: page.as, script }, ctx);
  const by = { kind: "person", person: page.as.person };
  const project = await db.makeWorkspace(
    {
      workspace: db.pi,
      kind: Project.name,
      name: "Studio",
      input: { folder: page.server.home, model: { provider, model: "faux-1", thinking: "off" } },
      by,
    },
    ctx,
  );
  const session = await db.makeWorkspace(
    { workspace: project, kind: SessionWorkspace.name, name: "Review workspace", input: {}, by },
    ctx,
  );
  return { page, b, by, session, project, url: `/w/${db.pi}/${project}/${session}?app=uesyn.studio.app` };
}
test("Studio explains an incompatible Transcript instead of loading forever", { skip: BROWSER_SKIP, timeout: 120000 }, async (t) => {
  // Only the staged Studio expects a newer registry. Leave the real Transcript and its consumers intact.
  const studio = await subset(t, ["studio", ...companions]);
  const dir = resolve(studio, "plugins/studio");
  const sdk = "@earendil-works/pi-roam/v1/web/transcript";
  writeFileSync(resolve(dir, "future.ts"), `
    export * from "${sdk}";
    import { plugin } from "@earendil-works/pi-roam/v1";
    export const SessionParts = plugin("pi.transcript").registry("session-parts", { version: 999 });
  `);
  for (const file of ["frame.tsx", "settings.tsx"]) {
    const path = resolve(dir, file);
    writeFileSync(path, readFileSync(path, "utf8").replace(sdk, "./future.ts"));
  }
  const { page, b, url } = await workspace(t, ["ok"], undefined, [], DESKTOP, studio);
  await page.open(url);
  await b.wait(`document.body.innerText.includes('another version of Transcript')`);
  await b.click("[data-account]");
  await b.click('[data-me-section="studio"]');
  await b.wait(`document.querySelector('[role="dialog"]')?.innerText.includes('another version of Transcript')`);
});

test("Global sessions precede projects and fold independently", { skip: BROWSER_SKIP }, async (t) => {
  const { page, b, by, session, url } = await workspace(t, ["ok"]);
  const db = await thingsStore(page.server.host, ctx);
  const global = await db.makeWorkspace(
    { workspace: db.pi, kind: SessionWorkspace.name, name: "Global notes", input: {}, by },
    ctx,
  );
  await page.open(url);
  const row = (id) => `document.querySelector('[data-studio-session="${id}"]')`;
  const first = `${row(global)}?.compareDocumentPosition(${row(session)}) & Node.DOCUMENT_POSITION_FOLLOWING`;
  await b.wait(`${row(session)} && (${first})`);
  await b.click("[data-studio-global]");
  await b.wait(`!${row(global)} && ${row(session)}?.checkVisibility()`);
  await b.wait(`document.querySelector('[data-studio-add="${db.pi}"]:enabled')?.checkVisibility()`);
  await b.click("[data-studio-global]");
  await b.wait(first);
});

test("Global + starts a Local session in Studio", { skip: BROWSER_SKIP, timeout: 90000 }, async (t) => {
  const { page, b, url } = await workspace(t, ["ok"]);
  const db = await thingsStore(page.server.host, ctx);
  const add = `[data-studio-add="${db.pi}"]`;
  await page.open(url);
  await b.wait(`document.querySelector('${add}:enabled')?.title === 'New global session'`);
  await b.click(add);
  await b.wait(`document.querySelector('[data-start-project]')?.innerText.includes('Global')`);
  const button = (label) =>
    `Array.from(document.querySelectorAll('[data-worktrees-start] button')).find(e => e.innerText.trim() === '${label}')`;
  await b.wait(`${button("Use Local")}?.checkVisibility()`);
  assert.equal(await b.evaluate(`${button("Start session")}.disabled`), true);
  await b.evaluate(`${button("Use Local")}.click()`);
  await b.wait(`${button("Start session")}?.disabled === false`);
  await b.evaluate(`${button("Start session")}.click()`);
  await b.wait(`!document.querySelector('[data-worktrees-start]') &&
    location.pathname.startsWith('/w/${db.pi}/') && location.pathname.split('/').length === 4 &&
    document.querySelector('[data-studio-tab][aria-current]')?.dataset.studioTab === location.pathname.split('/').at(-1)`);
  await b.click("[data-command-menu-button]");
  await b.wait(`document.querySelector('[data-command-row="New session"]')?.checkVisibility()`);
  await b.click('[data-command-row="New session"]');
  await b.wait(`document.activeElement?.matches('${add}')`);
  assert.deepEqual(page.server.pageErrors, []);
});

test(
  "Live session: chat, previews, hosted things, terminal, commands and restore",
  { skip: BROWSER_SKIP, timeout: 120000 },
  async (t) => {
    const { page, b, session, by, url } = await workspace(t, ["Session restored successfully."]);
    const { thing } = await page.server.host.root(
      async (context) =>
        makeThing(
          await context.get(Things, {}),
          DocumentKind,
          { workspace: session, name: "Review notes", input: { markdown: "Deployment checklist" }, by },
          context,
        ),
      ctx,
    );
    for (let i = 0; i < 45; i++) writeFileSync(resolve(page.server.home, `note-${i}.txt`), "example");

    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const absent = (selector) => b.wait(`!document.querySelector('${selector}')`);
    await page.open(url);
    await visible("[data-message]");
    await b.type("[data-message]", "Check workspace");
    await b.click("[data-composer-send]");
    await b.wait(`document.body.innerText.includes('Session restored successfully.')`);
    await b.click("[data-providers-model-trigger]");
    await visible("[data-providers-models]");
    for (const type of ["keyDown", "keyUp"])
      await b.call("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    await b.wait(`!!document.querySelector('[data-transcript-quote]')`);
    await b.evaluate(`document.querySelector('[data-transcript-quote]').click()`);
    await b.wait(
      `document.querySelector('[data-message]')?.textContent.includes('Session restored successfully.')`,
    );
    await b.evaluate(
      `(()=>{const dataTransfer=new DataTransfer();dataTransfer.items.add(new File(['notes'],'review.txt',{type:'text/plain'}));document.querySelector('[data-attach-drop]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}))})()`,
    );
    await visible('[data-chip-kind="upload"]');
    await b.type("[data-message]", "unsent draft");
    const draft = () =>
      b.wait(
        `document.querySelector('[data-message]')?.textContent.includes('unsent draft') || document.querySelector('[data-message]')?.value?.includes('unsent draft')`,
      );
    await draft();
    await b.click("[data-explorer-mode]");
    for (const name of ["note-0.txt", "note-1.txt"]) {
      const file = `[data-explorer] [role=treeitem][title$="/${name}"]`;
      await visible(file);
      await b.click(file);
      await visible(`[data-explorer-tab$="/${name}"]`);
    }
    await b.click("[data-explorer-close]");
    await absent("[data-explorer-mode-panel]");
    assert.equal(await b.evaluate(`document.querySelectorAll('[data-pane-tab]').length`), 1);
    await visible("[data-message]");
    await draft();
    await b.click("[data-studio-add-view]");
    const doc = `[data-studio-thing="${thing}"]`;
    await visible(doc);
    await b.click(doc);
    await b.wait(
      `document.querySelector('[data-markdown-documents-text]')?.textContent.includes('Deployment checklist')`,
    );
    await b.wait(
      `document.querySelector('[data-pane-tab="thing:${thing}"]')?.textContent.includes('Review notes')`,
    );
    await b.click('[data-pane-tab="transcript"]');
    await visible("[data-message]");
    const bottom = '[data-studio-edge="bottom"]';
    await b.wait(`!document.querySelector('${bottom}')`);
    await b.click('[data-studio-terminal]');
    await visible("[data-terminals-new]");
    await b.click("[data-terminals-new]");
    await visible('[data-terminal-state="connected"]');
    await b.evaluate(`document.querySelector('[data-terminal-input]').focus()`);
    await b.call("Input.insertText", { text: "echo STUDIO_$((6 * 7))" });
    await b.call("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    await b.call("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    const output = () =>
      b.wait(`document.querySelector('[data-terminal-screen]')?.textContent.includes('STUDIO_42')`);
    await output();
    const terminal = await b.evaluate(`document.querySelector('[data-terminal]').dataset.terminal`);
    await b.click("[data-studio-terminal]");
    await absent("[data-terminal]");
    await b.click("[data-studio-terminal]");
    await visible(`[data-terminal="${terminal}"]`);
    await output();
    const right = '[data-studio-edge="right"]';
    await b.wait(`!document.querySelector('${right}')`);
    const files = '[data-pane-body][data-pane="side:pi.files.pane"]';
    await b.click("[data-command-menu-button]");
    await b.click('[data-command-row="Browse files"]');
    await visible('[data-files-entry="note-0.txt"]');
    await visible(files);
    const divider = '[data-pane-divider][aria-orientation="vertical"]';
    const before = await b.box(files);
    await dragDivider(b, divider, before.x + 55, before.y + 100);
    const width = (await b.box(files)).width;
    assert.ok(width < before.width - 30);
    await b.click(right);
    await absent(files);
    await b.click("[data-command-menu-button]");
    const command = '[data-command-row="Browse files"]';
    await visible(command);
    await b.click(command);
    await visible(files);
    await b.size(PHONE);
    await visible('[data-studio-sheet="tabs"]');
    await b.click('[data-studio-sheet="tabs"]');
    await b.click('[data-studio-open-view="side:pi.files.pane"]');
    await visible('[data-studio-mobile-view="side:pi.files.pane"]');
    await b.click("[data-studio-back]");
    await visible("[data-message]");
    await draft();
    await b.size(DESKTOP);
    await visible(files);
    await page.open(url);
    await visible(files);
    await draft();
    assert.ok(Math.abs((await b.box(files)).width - width) < 1);
    await b.click(`[data-pane-tab="thing:${thing}"]`);
    await visible("[data-markdown-documents-text]");
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Agent requests appear beside Chat without taking focus; subagent views follow their own conversation",
  { skip: BROWSER_SKIP, timeout: 100000 },
  async (t) => {
    const { page, b, url } = await workspace(t, [
      callAnswer("codemode", {
        code: `
 const {document}=await tools.pi__markdown_documents__document__make({name:'Agent notes',markdown:'Notes sent to workspace'});
 await tools.pi__things__workspace__open({thing:document});
 return await tools.pi__subagents__tools__spawn({name:'reviewer',task:'Review',tools:[]});
 `,
      }),
      "Review complete.",
    ]);
    await page.open(url);
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    await visible("[data-message]");
    await b.type("[data-message]", "Start review");
    await b.click("[data-composer-send]");
    await visible("[data-subagents-summary]");
    await visible("[data-markdown-documents-text]");
    assert.equal(
      await b.evaluate(`document.querySelector('[data-studio-area]').dataset.studioArea`),
      "transcript",
    );
    await b.click("[data-subagents-summary]");
    await visible('[data-subagents-row="reviewer"]');
    await b.click('[data-subagents-row="reviewer"] button');
    await visible("[data-subagents-pane]");
    await b.wait(
      `document.querySelector('[data-pane-tab="side:pi.subagents.pane"]')?.textContent.includes('reviewer')`,
    );
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Session menus merge Coding rail actions with Studio actions",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, by, project, url } = await workspace(t, ["ok"], undefined, [
      resolve(import.meta.dirname, "fixtures/actions"),
    ]);
    const db = await thingsStore(page.server.host, ctx);
    const id = await db.makeWorkspace(
      { workspace: project, kind: SessionWorkspace.name, name: "Other", input: {}, by },
      ctx,
    );
    await page.open(url);
    const menu = `[data-studio-more="${id}"]`;
    const check = async (action, expected) => {
      const inspect = `[data-studio-action="${action}"]`;
      await b.wait(`document.querySelector('${menu}')?.checkVisibility()`);
      await b.click(menu);
      await b.wait(`document.querySelector('${inspect}')?.checkVisibility()`);
      assert.deepEqual(
        await b.evaluate(
          `Array.from(document.querySelectorAll('[data-studio-action]'), e => e.dataset.studioAction)`,
        ),
        expected,
      );
      await b.click(inspect);
      await b.wait(`document.body.dataset.inspected === '${id}' && !document.querySelector('${inspect}')`);
      await b.evaluate(`delete document.body.dataset.inspected`);
    };
    await check("test.actions.inspect", [
      "new",
      "rename",
      "move",
      "share",
      "test.actions.inspect",
      "settings",
      "test.actions.live",
      "archive",
      "uesyn.worktree-session.delete-session",
    ]);
    assert.equal(await b.evaluate(`!!document.querySelector("[data-studio-archive]")`), true);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test("Creation and deletion both use Worktree Session", { skip: BROWSER_SKIP, timeout: 90000 }, async (t) => {
  const { page, b, url, session, project } = await workspace(t, ["Ready"]);
  await page.open(url);
  const add = `[data-studio-add="${project}"]`;
  await b.wait(`document.querySelector('${add}')?.title === 'New session with worktree…'`);
  await b.click(add);
  await b.wait(`!!document.querySelector('[data-worktrees-start]')`);
  await b.escape();
  await b.wait(`!document.querySelector('[data-worktrees-start]')`);
  await b.click(`[data-studio-more="${session}"]`);
  await b.wait(
    `document.querySelector('[data-studio-action="uesyn.worktree-session.delete-session"]')?.checkVisibility()`,
  );
  assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-action="delete"]')`), false);
  await b.click('[data-studio-action="uesyn.worktree-session.delete-session"]');
  await b.wait(`document.querySelector('[data-delete-target="${session}"]')?.checkVisibility()`);
  await b.click("[data-delete-cancel]");
  assert.deepEqual(page.server.pageErrors, []);
});

test(
  "Session menu targets its row, confirms deletion and works on a phone",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, by, session, project, url } = await workspace(t, ["ok"]);
    const db = await thingsStore(page.server.host, ctx);
    const make = (name) =>
      db.makeWorkspace({ workspace: project, kind: SessionWorkspace.name, name, input: {}, by }, ctx);
    const second = await make("Second session"),
      third = await make("Remove this session");
    await page.open(url);
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const absent = (selector) => b.wait(`!document.querySelector('${selector}')`);
    const row = (id) => `[data-studio-session="${id}"]`;
    const menu = (id) => `[data-studio-more="${id}"]`;
    const pick = async (id, action) => {
      const item = `[data-studio-session-menu="${id}"] [data-studio-action="${action}"]`;
      await visible(item);
      await b.click(item);
    };
    // The sheet grows as the Git probe finishes. Do not click a moving target.
    const decide = async (id, choice) => {
      const form = `[data-delete-target="${id}"]`;
      await visible(form);
      await b.wait(
        `document.querySelector('${form}')?.innerText.includes('Only the session can be deleted.')`,
      );
      await b.click(`${form} [data-delete-${choice}]`);
      await absent("[data-delete-session]");
    };
    await visible("[data-message]");
    await visible(row(second));
    await b.evaluate(
      `document.querySelector('${row(third)}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`,
    );
    await pick(third, "uesyn.worktree-session.delete-session");
    await visible(`[data-delete-target="${third}"]`);
    await b.wait(`document.body.innerText.includes('Remove this session')`);
    await decide(third, "cancel");
    await visible(row(third));
    await b.evaluate(`document.querySelector('${row(third)}').focus()`);
    for (const type of ["keyDown", "keyUp"])
      await b.call("Input.dispatchKeyEvent", {
        type,
        key: "F10",
        code: "F10",
        modifiers: 8,
        windowsVirtualKeyCode: 121,
      });
    await pick(third, "uesyn.worktree-session.delete-session");
    await decide(third, "confirm");
    await absent(row(third));
    await visible(row(session) + "[aria-current]");
    await b.click(row(second));
    await visible(row(second) + "[aria-current]");
    await b.click(menu(second));
    await pick(second, "uesyn.worktree-session.delete-session");
    await decide(second, "confirm");
    await absent(row(second));
    await absent(`[data-studio-tab="${second}"]`);
    await visible("[data-studio-empty]");
    await b.wait(`location.pathname.split('/').at(-1) === '${project}'`);
    assert.equal(await b.evaluate(`navigation.entries().some(entry => entry.url?.includes('/${second}'))`), false);
    await visible(`[data-studio-tab="${session}"]`);
    await b.click(row(session));
    await visible(row(session) + "[aria-current]");
    const desktopRow = await b.box(row(session));
    await b.size(PHONE);
    await visible("[data-studio][data-phone]");
    await b.click("[data-studio-toggle]");
    await visible(menu(session));
    // Compact desktop spacing must not shrink the phone's touch targets.
    const phoneRow = await b.box(row(session));
    assert.ok(phoneRow.height > desktopRow.height && phoneRow.height >= 48);
    const more = await b.box(menu(session));
    assert.ok(more.width >= 48 && more.height >= 48);
    await b.click(menu(session));
    await pick(session, "uesyn.worktree-session.delete-session");
    await decide(session, "cancel");
    await visible(row(session));
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Studio preferences work outside a session and sync only for the signed-in person",
  { skip: BROWSER_SKIP, timeout: 75000 },
  async (t) => {
    const page = await openPage({ plugins: [studioRoot], viewport: DESKTOP, as: owner }, ctx);
    t.after(() => page.close(ctx));
    const b = page.browser;
    await page.open("/?modal=pi.chrome.me/studio");
    const checked = (on) =>
      b.wait(`document.querySelector('[data-studio-branches]')?.getAttribute('aria-checked') === '${on}'`);
    await checked(true);
    await b.click("[data-studio-branches]");
    await checked(false);
    const key = PersonalSettings.name;
    const read = (client) =>
      client.root(async (c) => (await c.get(MyPreferences, { key })).current.value.value, ctx);
    const other = await person(page.server, { name: "Reader" }, ctx);
    assert.deepEqual(await read(await page.server.client(other, ctx)), {});
    const second = await page.server.client(page.as, ctx);
    assert.deepEqual(await read(second), { sessions: { showBranches: false } });
    for (const viewport of [DESKTOP, PHONE]) {
      await b.size(viewport);
      for (const scheme of ["light", "dark"]) {
        await b.colorScheme(scheme);
        await b.wait(
          `document.querySelector('[data-studio-branches]')?.checkVisibility() && document.documentElement.scrollWidth <= innerWidth`,
        );
      }
    }
    await second.root(
      async (c) => (await c.get(MyPreferences, { key })).set({ version: PersonalSettings.version, value: {} }, c),
      ctx,
    );
    await checked(true);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Studio reads pi.json defaults, preserves personal choices and resets them",
  { skip: BROWSER_SKIP, timeout: 120000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["Ready"], "Changes pi.json");
    const file = resolve(page.server.dataDir, "pi.json");
    const configure = (width, layout) =>
      writeFileSync(
        file,
        JSON.stringify({
          kinds: {
            "uesyn.studio.defaults": {
              value: {
                sidebar: { width, collapsed: false },
                sessions: { showBranches: false },
                layout,
                activityBar: {
                  order: ["pi.terminals.pane", "pi.debug.session-info"],
                  hidden: ["uesyn.threads.inbox"],
                },
                icons: { "pi.debug.session-info": "branch" },
              },
            },
          },
        }),
        { mode: 0o600 },
      );
    configure(311, { right: ["uesyn.threads.inbox"] });
    await page.open(url);
    const width = `document.querySelector('[data-studio-sidebar] [role="separator"][aria-orientation="vertical"]')?.getAttribute('aria-valuenow')`;
    await b.wait(`${width}==='311'`);
    await b.wait(`document.querySelector('[data-studio-tool]')?.dataset.studioTool==='pi.debug.session-info'`);
    await b.wait(`document.querySelector('[data-studio-terminal]')?.checkVisibility()`);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool="pi.terminals.pane"]')`), false);
    assert.equal(
      await b.evaluate(`!!document.querySelector('[data-studio-tool="uesyn.threads.inbox"]')`),
      false,
    );
    await openLayout(b);
    await b.click("[data-studio-disclosure=icons]");
    const glyph = `document.querySelector('[data-studio-tool="pi.debug.session-info"] svg').innerHTML`;
    const selectIcon = (value) => chooseLayout(b, "icon:pi.debug.session-info", value);
    await b.wait(
      `document.querySelector('[data-studio-picker="icon:pi.debug.session-info"]')?.textContent.includes('Branch')`,
    );
    const inherited = JSON.stringify(await b.evaluate(glyph));
    await selectIcon("inbox");
    await b.wait(`${glyph} !== ${inherited}`);
    const inbox = JSON.stringify(await b.evaluate(glyph));
    await selectIcon("notifications");
    await b.wait(`${glyph} !== ${inbox} && ${glyph} !== ${inherited}`);
    const bell = JSON.stringify(await b.evaluate(glyph));
    await selectIcon("folder");
    await b.wait(`${glyph} !== ${bell}`);
    await selectIcon("");
    await b.wait(`${glyph} === ${inherited}`);
    await b.wait(
      `document.querySelector('[data-studio-branches]')?.getAttribute('aria-checked') === 'false'`,
    );
    await closeLayout(b);
    await b.evaluate(
      `document.querySelector('[data-studio-sidebar] [aria-orientation="vertical"][role="separator"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`,
    );
    await b.wait(`${width}==='327'`);
    configure(277, { right: ["pi.debug.session-info"] });
    await page.open(url);
    await b.wait(`${width}==='327'`);
    await openLayout(b);
    await b.click("[data-studio-reset]");
    await b.wait(`${width}==='277'`);
    await b.wait(`!!document.querySelector('[data-studio-assigned="pi.debug.session-info"]')`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

for (const viewport of [DESKTOP, PHONE, { ...PHONE, width: 844, height: 390 }])
  test(
    `Floating assignment retains Btw between composer launches (${viewport.width})`,
    { skip: BROWSER_SKIP, timeout: 90000 },
    async (t) => {
      const { page, b, url } = await workspace(
        t,
        ["main reply", "side reply\n\n".repeat(60)],
        "Changes pi.json",
        [],
        viewport,
      );
      writeFileSync(
        resolve(page.server.dataDir, "pi.json"),
        JSON.stringify({
          kinds: {
            "uesyn.studio.defaults": {
              value: { layout: { floating: ["uesyn.btw.pane", "pi.debug.session-info"] } },
            },
          },
        }),
        { mode: 0o600 },
      );
      await page.open(url);
      await b.wait('!!document.querySelector("[data-message]")');
      await b.type("[data-message]", "hello");
      if (viewport.phone) await b.click("[data-composer-send]");
      else await b.enter();
      await b.wait('document.body.innerText.includes("main reply")');
      const launch = 'button[title="Ask a side question"]';
      const narrow = viewport.width < 768;
      const input = narrow
        ? "[data-studio-mobile-view] [data-btw-input]"
        : "[data-studio-floating] [data-btw-input]";
      await b.click(launch);
      await b.wait(`document.querySelector('${input}')?.checkVisibility()`);
      await b.wait(`document.querySelector('${input}')===document.activeElement`);
      await b.type(input, "question");
      if (viewport.phone) {
        const height = viewport.width > viewport.height ? 210 : 365;
        await b.evaluate(
          `(()=>{const v=window.visualViewport;Object.defineProperty(v,'height',{configurable:true,value:${height}});v.dispatchEvent(new Event('resize'));})()`,
        );
        const submit = '[data-btw] button[aria-label="Send"]';
        for (const selector of [input, submit]) {
          await b.wait(
            `(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return r.height>0 && r.top>=0 && r.bottom<=${height}})()`,
          );
        }
        await b.click(submit);
        await b.evaluate(
          `(()=>{const v=window.visualViewport;delete v.height;v.dispatchEvent(new Event('resize'));})()`,
        );
      } else await b.enter();
      await b.wait('document.body.innerText.includes("side reply")');
      const log = "[data-btw-thread]:not([hidden]) [data-btw-log]";
      const scroller = `document.querySelector('${log}')`;
      await b.wait(`${scroller}.scrollHeight > ${scroller}.clientHeight && ${scroller}.scrollTop > 0`);
      const { x, y, width, height } = await b.box(log);
      await b.call("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: x + width / 2,
        y: y + height / 2,
        deltaX: 0,
        deltaY: -120,
      });
      await b.wait(`document.querySelector('[data-btw] button[aria-label="Latest answer"]')?.checkVisibility()`);
      await b.click('[data-btw] button[aria-label="Latest answer"]');
      await b.wait(`${scroller}.scrollHeight - ${scroller}.clientHeight - ${scroller}.scrollTop <= 1`);
      await b.type(input, "draft");
      if (narrow) {
        await b.wait(`document.querySelector('[data-studio-back]')?.checkVisibility()`);
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-floating]')`), false);
        for (const scheme of ["light", "dark"]) {
          await b.colorScheme(scheme);
          await b.wait(
            `document.querySelector('${input}')?.checkVisibility() && document.documentElement.scrollWidth <= innerWidth`,
          );
        }
        await b.click("[data-studio-back]");
        await b.click(launch);
        await b.wait(`document.querySelector('${input}')?.innerText.includes('draft')`);
        assert.deepEqual(page.server.pageErrors, []);
        return;
      }
      await b.escape();
      await b.wait(`!document.querySelector('[data-studio-floating]')`);
      await b.click(launch);
      await b.wait('document.body.innerText.includes("side reply")');
      await b.wait(`document.querySelector('${input}')?.innerText.includes('draft')`);
      const dialog = "[data-studio-floating]";
      const close = `${dialog} [aria-label="Close dialog"]`;
      assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-edge="floating"]')`), false);
      assert.equal(
        await b.evaluate(
          `!!document.querySelector('${dialog} :is([data-pane-tabs], [data-studio-add-view], [data-pane-group-menu])')`,
        ),
        false,
      );
      for (const scheme of ["light", "dark"]) {
        await b.colorScheme(scheme);
        await b.wait(`(() => {
          const button = document.querySelector('${close}');
          const box = button?.getBoundingClientRect();
          return box && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })()`);
      }
      await b.click(close);
      await b.wait(`!document.querySelector('${dialog}')`);
      if (!viewport.phone) {
        const info = '[data-studio-tool="pi.debug.session-info"]';
        await b.click(info);
        await b.wait(
          `document.querySelector('${dialog} [data-studio-view="pi.debug.session-info"]')?.checkVisibility()`,
        );
        assert.equal(await b.evaluate(`!!document.querySelector('${input}')`), false);
        for (const type of ["mousePressed", "mouseReleased"])
          await b.call("Input.dispatchMouseEvent", { type, x: 10, y: 10, button: "left", clickCount: 1 });
        await b.wait(`!document.querySelector('${dialog}')`);
        await b.wait(`document.querySelector('${info}')?.getAttribute('aria-pressed') === 'false'`);
      }
      await b.click(launch);
      await b.wait('document.body.innerText.includes("side reply")');
      await b.wait(`document.querySelector('${input}')?.innerText.includes('draft')`);
      await b.click(close);
      await b.wait(`!document.querySelector('${dialog}')`);
      if (!viewport.phone) {
        // A dismissed tool can still be placed in an ordinary tab via +.
        await b.click("[data-studio-add-view]");
        await b.click('[data-studio-pick="uesyn.btw.pane"]');
        await b.wait(`document.querySelector('[data-pane-tab="side:uesyn.btw.pane"]')?.checkVisibility()`);
        await b.wait(`document.querySelector('[data-btw-input]')?.innerText.includes('draft')`);
        await b.click('[data-pane-close="side:uesyn.btw.pane"]');
        await b.wait(`!document.querySelector('[data-btw-input]')`);
      }
      assert.deepEqual(page.server.pageErrors, []);
    },
  );

test(
  "Restoring a visible Btw pane does not focus it; explicit launches still do",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["Ready"], "Changes pi.json", []);
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: { "uesyn.studio.defaults": { value: { layout: { right: ["uesyn.btw.pane"] } } } },
      }),
      { mode: 0o600 },
    );
    const launch = 'button[title="Ask a side question"]';
    const focused = `document.activeElement?.matches('[data-btw-input]')`;
    await page.open(url);
    await b.wait(`!!document.querySelector('${launch}')`);
    await b.click(launch);
    await b.wait(focused);
    await b.click("[data-message]");
    await b.wait(`document.querySelector('[data-studio-area]')?.dataset.studioArea==='transcript'`);
    await page.open(url);
    await b.wait(`document.querySelector('[data-btw-input]')?.checkVisibility()`);
    // Let the restored pane's effects and any scheduled focus run.
    await b.evaluate(
      `new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))`,
    );
    assert.equal(await b.evaluate(focused), false);
    await b.click(launch);
    await b.wait(focused);
    await b.type("[data-btw-input]", "keep this draft");
    await b.click('[data-btw] button[aria-label="New question"]');
    await b.wait(`document.querySelectorAll('[data-btw-input]').length===2 && ${focused}`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Floating dialog routes Files opens and isolates pane shortcuts",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["Ready"], "Changes pi.json", [
      resolve(import.meta.dirname, "fixtures/floating"),
    ]);
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "uesyn.studio.defaults": {
            value: {
              layout: {
                floating: ["test.floating.launcher"],
                right: ["pi.debug.session-info"],
              },
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const launch = '[data-studio-tool="test.floating.launcher"]';
    const files = '[data-pane-tab="side:pi.files.pane"]';
    const info = '[data-pane-tab="side:pi.debug.session-info"]';
    const closed = `!document.querySelector('[data-studio-floating]')`;
    await page.open(url);
    await visible(launch);
    await b.click('[data-studio-tool="pi.debug.session-info"]');
    await visible(info);
    await b.click(launch);
    await visible("[data-studio-floating] [data-launch-background]");
    await b.click("[data-launch-background]");
    await visible("[data-studio-floating] [data-launch-files]");
    await b.click("[data-launch-files]");
    await b.wait(closed);
    await visible(files);
    const shortcut = async (second) => {
      for (const [key, code, windowsVirtualKeyCode, modifiers] of [
        [";", "Semicolon", 186, process.platform === "darwin" ? 4 : 2],
        second,
      ])
        for (const type of ["keyDown", "keyUp"])
          await b.call("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
    };
    await b.click(info);
    await b.click(launch);
    await visible("[data-studio-floating] [data-launch-background]");
    await b.click("[data-launch-background]");
    // Only the underlying layout has a group to the left. Its handler must
    // not receive this key while the dialog is open.
    const left = ["ArrowLeft", "ArrowLeft", 37, 0];
    const close = ["w", "KeyW", 87, 0];
    await shortcut(left);
    await visible("[data-studio-floating] [data-launch-background]");
    await b.click("[data-launch-background]");
    await shortcut(close);
    await b.wait(closed);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-edge="floating"]')`), false);
    await visible(info);
    // Focus the pane, not the tab strip: with Files beside Info, the strip
    // handles Left itself for keyboard tab navigation.
    await b.click(info);
    await b.click('[data-pane-body][data-pane="side:pi.debug.session-info"]');
    await shortcut(left);
    await b.wait(`document.querySelector('[data-studio-area]')?.dataset.studioArea==='transcript'`);
    await b.click(info);
    await shortcut(close);
    await b.wait(`!document.querySelector('${info}')`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Mobile drawer, preview pinning, recent tabs and launcher",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["ok"], undefined, [resolve(import.meta.dirname, "fixtures/previews")], PHONE);
    for (const name of ["alpha.txt", "beta.txt", "gamma.txt"])
      writeFileSync(resolve(page.server.home, name), name);
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const explorer = "[data-explorer-mode]";
    const tabs = '[data-studio-sheet="tabs"]';
    const openFile = async (name) => {
      await b.click("[data-studio-back]");
      await visible(`[data-preview="${name}"]`);
      await b.click(`[data-preview="${name}"]`);
      await visible(`[data-resource="file"] [title$="/${name}"]`);
      await b.wait(`!!document.querySelector('[data-studio-sidebar][hidden]')`);
    };
    await page.open(url);
    await visible(explorer);
    await visible("[data-message]");
    await b.type("[data-message]", "mobile draft");
    await openFile("alpha.txt");
    for (const [target, icon] of [
      ["[data-studio-toggle]", 24],
      [tabs, 24],
      ['[data-studio-sheet="views"]', 24],
      ["[data-temporary] [data-studio-pin]", 20],
      ["[data-temporary] [data-studio-close-view]", 20],
    ]) {
      const rect = await b.box(target);
      assert.ok(rect.width >= 48 && rect.height >= 48, target);
      assert.equal((await b.box(`${target} svg`)).width, icon, target);
    }
    await b.click("[data-temporary] [data-studio-pin]");
    await openFile("beta.txt");
    await openFile("gamma.txt");
    await b.size({ ...PHONE, width: 844, height: 390 });
    // Studio follows the same breakpoint as Chrome, including on touch devices.
    await visible("[data-studio]:not([data-phone])");
    await b.size(PHONE);
    await visible('[data-studio-view-bar] [data-studio-sheet="tabs"]');
    await b.click(tabs);
    await visible("[data-studio-open-view]");
    const names = await b.evaluate(
      `Array.from(document.querySelectorAll('[data-studio-open-view]'),el=>el.innerText)`,
    );
    assert.equal(names.length, 2);
    assert.match(names[0], /alpha/);
    assert.match(names[1], /gamma/);
    await b.escape();
    const preview = "[data-studio-preview]";
    await b.click(preview);
    await b.click(preview);
    await b.wait(`!document.querySelector('${preview}')`);
    await b.click("[data-studio-back]");
    await visible("[data-message]");
    await b.wait(`document.querySelector('[data-message]')?.textContent.includes('mobile draft')`);
    await b.click('[data-studio-sheet="views"]');
    await visible('[data-studio-tool="pi.terminals.pane"]');
    assert.equal(
      await b.evaluate(`!!document.querySelector('[data-studio-tool="uesyn.explorer.tree"]')`),
      false,
    );
    await b.click('[data-studio-tool="pi.terminals.pane"]');
    await visible("[data-terminals-new]");
    await b.click(tabs);
    await visible('[data-studio-open-view="side:pi.terminals.pane"]');
    const term = "side:pi.terminals.pane";
    const shortcut = `[data-studio-shortcut="${term}"]`;
    const pin = `[data-studio-list="tabs"] [data-studio-pin="${term}"]`;
    await b.click(pin);
    await visible(`${pin}[aria-pressed="true"]`);
    await b.escape();
    await b.click("[data-studio-back]");
    await visible(shortcut);
    await b.reload();
    await visible(shortcut);
    await b.click(shortcut);
    await visible("[data-terminals-new]");
    await b.click(tabs);
    await b.click(pin);
    await visible(`${pin}[aria-pressed="false"]`);
    await b.escape();
    await visible(`[data-temporary] ${shortcut}`);
    await b.click("[data-studio-back]");
    await b.wait(`!document.querySelector('${shortcut}')`);
    await b.click(tabs);
    await visible(`[data-studio-open-view="${term}"]`);
    await b.click(`[data-studio-close-view="${term}"]`);
    await b.wait(`!document.querySelector('[data-studio-open-view="${term}"]')`);
    await b.escape();
    await b.size({ ...PHONE, width: 320 });
    await openFile("beta.txt");
    const closePreview = "[data-temporary] [data-studio-close-view]";
    await visible(closePreview);
    const rect = await b.box(closePreview);
    const label = await b.box("[data-temporary] [data-studio-shortcut]");
    const back = await b.box("[data-studio-back]");
    assert.ok(label.width >= 48 && label.x >= back.x + back.width - 1);
    assert.ok(label.x + label.width <= rect.x + 1);
    assert.ok(rect.width >= 48 && rect.height >= 48 && rect.x + rect.width <= (await b.box(tabs)).x + 1);
    await b.click(closePreview);
    await visible("[data-message]");
    await b.size({ ...PHONE, width: 430 });
    await b.click("[data-studio-shortcut] ~ [data-studio-close-view]");
    await b.wait(`document.querySelectorAll('[data-studio-shortcut]').length === 1`);
    await visible("[data-message]");
    await b.size({ ...DESKTOP, width: 844, height: 390 });
    await visible("[data-studio]:not([data-phone])");
    await b.size({ ...PHONE, width: 1024, height: 768 });
    await visible("[data-studio]:not([data-phone])");
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Phone uses Explorer mode and respects shortcut choices",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["ok"], "Changes pi.json", [], { ...PHONE, width: 320 });
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "uesyn.studio.defaults": {
            value: {
              activityBar: { order: ["pi.debug.session-info"], hidden: ["uesyn.threads.inbox"] },
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    await page.open(url);
    const explorer = "[data-explorer-mode]";
    await b.click(explorer);
    await b.wait(`document.querySelector('[data-explorer]')?.checkVisibility()`);
    await b.click("[data-explorer-close]");
    await b.wait(`!document.querySelector('[data-explorer-mode-panel]')`);
    await b.click("[data-studio-toggle]");
    await b.wait(`document.querySelector('[data-studio-global-settings]')?.checkVisibility()`);
    await b.click("[data-studio-toggle]");
    await b.click('[data-studio-sheet="views"]');
    await b.wait(`document.querySelector('[data-studio-tool="pi.terminals.pane"]')?.checkVisibility()`);
    assert.equal(
      await b.evaluate(`document.querySelector('[data-studio-tool]').dataset.studioTool`),
      "pi.debug.session-info",
    );
    assert.equal(
      await b.evaluate(
        `!!document.querySelector('[data-studio-tool="uesyn.explorer.tree"],[data-studio-tool="uesyn.threads.inbox"]')`,
      ),
      false,
    );
    // The sheet slides up and resizes as the session's things load.
    await b.wait(`(()=>{const row=document.querySelector('[data-studio-disclosure=more]');
      const box=row?.getBoundingClientRect();return box && row.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)) && !row.closest('[data-studio-list]').getAnimations().length})()`);
    await b.click("[data-studio-disclosure=more]");
    await b.wait(`document.querySelector('[data-studio-tool="uesyn.threads.inbox"]')?.checkVisibility()`);
    await b.escape();
    await b.wait(`!document.querySelector('[data-studio-list="views"]')`);
    await b.click('[data-studio-sheet="views"]');
    await b.wait(`document.querySelector('[data-studio-new-thing]')?.checkVisibility()`);
    await b.click("[data-studio-new-thing]");
    await b.wait(`document.querySelector('[data-things-add-thing]')?.checkVisibility()`);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-list="views"]')`), false);
    await b.escape();
    await b.wait(`!document.querySelector('[data-things-add-thing]')`);
    const bar = await b.box("[data-title-bar]");
    const strip = await b.box("[data-studio-view-bar]");
    assert.equal(strip.height, 48);
    assert.ok(strip.y >= bar.y + bar.height);
    await b.evaluate(`document.querySelector('[data-title-bar-slot="end"]').style.minWidth='144px'`);
    for (const target of ["[data-studio-toggle]", '[data-studio-sheet="sessions"]']) {
      const rect = await b.box(target);
      assert.ok(
        rect.width >= 24 && rect.height > 0 && rect.y >= bar.y && rect.y + rect.height <= bar.y + bar.height,
        JSON.stringify(rect),
      );
    }
    for (const target of [
      explorer,
      "[data-review-mode]",
      "[data-studio-back]",
      '[data-studio-sheet="tabs"]',
      '[data-studio-sheet="views"]',
    ]) {
      const rect = await b.box(target);
      assert.ok(
        rect.x >= 0 &&
          rect.x + rect.width <= 320 &&
          rect.width >= 48 &&
          rect.y >= strip.y &&
          rect.height >= 48 &&
          rect.y + rect.height <= strip.y + strip.height,
        JSON.stringify(rect),
      );
    }
    await b.evaluate(`document.querySelector('[data-title-bar-slot="end"]').style.minWidth=''`);
    // Personal overrides can be changed on a phone without touching
    // the desktop-only split and floating destinations.
    await openLayout(b);
    await b.click("[data-studio-disclosure=shortcuts]");
    await b.wait(`document.querySelector('[aria-label^="Move down:"]')?.checkVisibility()`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Studio Suite provides the same tools on desktop and phone without pi.json",
  {
    skip: BROWSER_SKIP || !process.env.STUDIO_SUITE,
    timeout: 90000,
  },
  async (t) => {
    const { page, b, url } = await workspace(
      t,
      ["ok"],
      undefined,
      [],
      DESKTOP,
      resolve(process.env.STUDIO_SUITE),
    );
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    await page.open(url);
    const checkReview = async () => {
      await visible("[data-explorer-mode]");
      await visible("[data-review-mode]");
      assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool^="uesyn.changes."]')`), false);
    };
    await checkReview();
    assert.equal(
      await b.evaluate(
        `!!document.querySelector('[data-studio-tool="pi.files.pane"],[data-studio-tool="pi.vcs.changes"]')`,
      ),
      false,
    );
    await openLayout(b);
    await visible('[data-studio-assigned="uesyn.btw.pane"]');
    await closeLayout(b);
    await b.call("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    await b.size(PHONE);
    await visible("[data-explorer-mode]");
    await b.click('[data-studio-sheet="views"]');
    await visible('[data-studio-tool="uesyn.threads.inbox"]');
    await checkReview();
    assert.equal(
      await b.evaluate(
        `!!document.querySelector('[data-studio-tool="uesyn.explorer.tree"],[data-studio-tool="pi.files.pane"]')`,
      ),
      false,
    );
    await b.escape();
    await b.wait(`!document.querySelector('[data-studio-list="views"]')`);
    await b.click("[data-explorer-mode]");
    await visible("[data-explorer-mode-panel] [data-explorer]");
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Workspace things open independently or inside the active session",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, by, session, project, url } = await workspace(t, ["ok"]);
    const add = async (workspace, name) =>
      (
        await page.server.host.root(
          async (context) =>
            makeThing(
              await context.get(Things, {}),
              DocumentKind,
              { workspace, name, input: { markdown: name + " body" }, by },
              context,
            ),
          ctx,
        )
      ).thing;
    const db = await thingsStore(page.server.host, ctx);
    const global = await add(db.pi, "Global document");
    const plan = await add(project, "Plan");
    const note = await add(session, "Note");
    const row = (id) => `[data-studio-content-row="${id}"]`;
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const body = (text) =>
      b.wait(
        `Array.from(document.querySelectorAll('[data-markdown-documents-text]')).some(n => n.checkVisibility() && n.textContent.includes('${text} body'))`,
      );
    await page.open(url);
    await visible(row(global));
    await visible(row(plan));
    await b.click("[data-studio-filter]");
    await b.click('[data-studio-filter-mode="sessionsOnly"]');
    await b.wait(`!document.querySelector('${row(plan)}')`);
    await b.click("[data-studio-filter]");
    await b.click('[data-studio-filter-mode="allThings"]');
    await visible(row(plan));
    await b.click(row(plan));
    await body("Plan");
    await visible(`[data-studio-tab="thing:${project}:${plan}"][aria-current]`);
    await page.open(url);
    await visible(`[data-studio-tab="thing:${project}:${plan}"]`);
    await b.click(`[data-studio-tab="thing:${project}:${plan}"]`);
    await body("Plan");
    for (const viewport of [PHONE, DESKTOP]) {
      await b.size(viewport);
      for (const scheme of ["light", "dark"]) {
        await b.colorScheme(scheme);
        await body("Plan");
        await b.wait("document.documentElement.scrollWidth <= innerWidth");
      }
    }
    await b.click(`[data-studio-close="thing:${project}:${plan}"]`);
    await visible(`[data-studio-tab="${session}"][aria-current]`);
    await b.click(`[data-studio-expand="${session}"]`);
    await visible(row(note));
    await b.click(row(note));
    await body("Note");
    await b.click(`[data-studio-more="${plan}"]`);
    await b.click(`[data-studio-side="${plan}"]`);
    await body("Plan");
    await visible(`[data-pane-tab="thing:${note}"]`);
    await visible(`[data-pane-tab="thing:${plan}"]`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test("Studio archives and restores a session with a subagent, then deletes it from Archive", { skip: BROWSER_SKIP, timeout: 90000 }, async (t) => {
  const { page, b, session, url } = await workspace(t, [
    callAnswer("codemode", {
      code: "return await tools.pi__subagents__tools__spawn({name:'reviewer',task:'Review',tools:[],wait:true});",
    }),
    "Review complete.",
    "Done.",
  ]);
  const db = await thingsStore(page.server.host, ctx);
  await page.open(url);
  const more = `[data-studio-more="${session}"]`;
  const restore = `[data-studio-restore="${session}"]`;
  const remove = `[data-studio-delete-archived="${session}"]`;
  const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
  const archive = async () => {
    await visible(more);
    await b.click(more);
    await b.click('[data-studio-action="archive"]');
    await b.wait(`!document.querySelector('${more},[data-studio-tab="${session}"]')`);
  };
  await visible("[data-message]");
  await b.type("[data-message]", "Start review");
  await b.click("[data-composer-send]");
  await visible('[data-subagents-summary-state="resting"]');
  await archive();
  await b.click("[data-studio-archive]");
  await visible(restore);
  assert.ok((await db.workspace(session, ctx)).archivedAt);
  await b.click(restore);
  await visible(more);
  await b.click(`[data-studio-session="${session}"]`);
  await visible("[data-subagents-summary]");
  await b.click("[data-subagents-summary]");
  await visible('[data-subagents-row="reviewer"]');
  await b.click("[data-subagents-summary]");
  assert.equal((await db.workspace(session, ctx)).archivedAt, 0);
  await archive();
  await visible(remove);
  for (const viewport of [DESKTOP, PHONE]) {
    await b.size(viewport);
    if (viewport === PHONE) {
      await visible("[data-studio][data-phone]");
      await visible('[data-studio-toggle][aria-pressed="true"]');
    }
    await visible(remove);
    for (const scheme of ["light", "dark"]) {
      await b.colorScheme(scheme);
      const box = await b.box(remove);
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width);
      if (viewport === PHONE) assert.ok(box.width >= 48 && box.height >= 48);
    }
  }
  await b.click(remove);
  await visible("[data-delete-cancel]");
  await b.click("[data-delete-cancel]");
  await b.wait('!document.querySelector("[data-delete-session]")');
  assert.ok((await db.workspace(session, ctx)).archivedAt);
  await b.click(remove);
  await b.wait('document.querySelector("[data-delete-confirm]")?.disabled === false');
  await b.click("[data-delete-confirm]");
  await b.wait(`!document.querySelector('${remove},[data-delete-session]')`);
  assert.equal(await db.workspace(session, ctx), undefined);
  assert.deepEqual(page.server.pageErrors, []);
});
