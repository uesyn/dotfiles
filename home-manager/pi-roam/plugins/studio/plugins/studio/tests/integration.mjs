import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Things, makeThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  BROWSER_SKIP,
  Browser,
  person,
  callAnswer,
  DESKTOP,
  PHONE,
  TEST_MODEL_PROVIDER,
  openPage,
  owner,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { chooseLayout, closeLayout, openMethods, setMethod } from "./fixtures/settings.mjs";

import { stagePlugin, studioRoot } from "./fixtures/studio.mjs";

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
  return { page, b, by, session, project, url: `/w/${db.pi}/${project}/${session}?app=local.studio.app` };
}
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
  await b.click("[data-studio-global]");
  await b.wait(first);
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
    const pending = "[data-pane-tab][data-pane-pending]";
    for (const name of ["note-0.txt", "note-1.txt"]) {
      const file = `[data-files-entry="${name}"]`;
      await visible(file);
      await b.click(file);
      await b.wait(`document.querySelector('${pending}')?.textContent.includes('${name}')`);
      assert.equal(await b.evaluate(`document.querySelectorAll('[data-pane-tab]').length`), 2);
    }
    await b.click(pending + " [data-pane-close]");
    await visible("[data-message]");
    await draft();
    await b.click("[data-studio-add-view]");
    // Explicitly add Files beside Chat despite its Filer default. Closing
    // that tab restores the sidebar without creating two Files views.
    const pickFiles = '[data-studio-pick="pi.files.pane"]';
    await visible(pickFiles);
    await b.click(pickFiles);
    await visible('[data-pane-tab="side:pi.files.pane"]');
    await absent("[data-studio-lower]");
    await b.click('[data-pane-close="side:pi.files.pane"]');
    await visible("[data-studio-lower]");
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
    await visible(bottom + ":disabled");
    await b.click('[data-studio-tool="pi.terminals.pane"]');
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
    await b.click(bottom);
    await absent("[data-terminal]");
    await b.click(bottom);
    await visible(`[data-terminal="${terminal}"]`);
    await output();
    const customize = '[aria-label="Customize layout"]';
    await b.click(customize);
    await chooseLayout(b, "filer", "");
    await closeLayout(b);
    const right = '[data-studio-edge="right"]';
    await visible(right + ":disabled");
    await b.click('[data-studio-tool="pi.files.pane"]');
    const files = '[data-pane-body][data-pane="side:pi.files.pane"]';
    await visible(files);
    await visible('[data-files-entry="note-0.txt"]');
    const divider = '[data-pane-divider][aria-orientation="vertical"]';
    const before = await b.box(files);
    await b.drag(divider, before.x + 55, before.y + 100);
    const width = (await b.box(files)).width;
    assert.ok(width < before.width - 30);
    const scroller = `${files} [data-studio-scroll]`;
    await b.evaluate(`document.querySelector('${scroller}').scrollTop=220`);
    await b.wait(`document.querySelector('${scroller}')?.scrollTop===220`);
    await b.click(right);
    await absent(files);
    await b.click("[data-command-menu-button]");
    const command = '[data-command-row="Browse files"]';
    await visible(command);
    await b.click(command);
    await visible(files);
    await b.wait(`document.querySelector('${scroller}')?.scrollTop===220`);
    await b.size(PHONE);
    await visible('[data-studio-sheet="views"]');
    await absent("[data-studio-filer]");
    await b.click('[data-studio-sheet="views"]');
    await b.click('[data-studio-tool="pi.files.pane"]');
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
  "Live and archived session menus only run actions from their own registries",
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
      "rename",
      "move",
      "share",
      "test.actions.inspect",
      "settings",
      "test.actions.live",
      "archive",
      "delete",
    ]);
    await db.setArchived({ parent: project, workspace: id, archived: true }, ctx);
    await b.click("[data-studio-archive]");
    await check("test.actions.archived", ["restore", "test.actions.archived", "delete"]);
    await b.click(menu);
    await b.wait(`document.querySelector('[data-studio-action="delete"]')?.checkVisibility()`);
    await b.click('[data-studio-action="delete"]');
    await b.wait(`document.querySelector('[data-studio-delete="${id}"]')?.checkVisibility()`);
    await b.click("[data-things-confirm-go]");
    await b.wait(`!document.querySelector('[data-studio-archived="${id}"]')`);
    assert.equal(await db.workspace(id, ctx), undefined);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Unavailable stored methods never fall back to built-in creation or deletion",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url, session, project } = await workspace(t, ["Ready"], "Changes pi.json");
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "local.studio.defaults": {
            value: { sessions: { createAction: "missing.create", deleteAction: "missing.delete" } },
          },
        },
      }),
      { mode: 0o600 },
    );
    await page.open(url);
    const db = await thingsStore(page.server.host, ctx);
    // A configured action without a provider must not silently run built-in creation or deletion.
    await b.wait(`document.querySelector('[data-studio-add="${project}"]')?.disabled`);
    await b.click(`[data-studio-more="${session}"]`);
    await b.wait(
      `document.querySelector('[data-studio-action="missing.delete"]')?.matches('[aria-disabled="true"], :disabled, [data-disabled]')`,
    );
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-action="delete"]')`), false);
    await b.click(`[data-studio-more="${session}"]`);
    await b.click('button[aria-label="Customize layout"]');
    await b.click("[data-studio-reset]");
    assert.equal(await b.evaluate(`document.querySelector('[data-studio-add="${project}"]').disabled`), true);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-default]')`), false);
    await page.open(url);
    await openMethods(b, db);
    await b.wait(`document.querySelector('[data-studio-default="create"]')?.value === 'missing.create'`);
    await setMethod(b, '[data-studio-default="create"]', "");
    await page.open(url);
    await b.wait(`document.querySelector('[data-studio-add="${project}"]')?.matches(':enabled')`);
    await openMethods(b, db);
    await b.wait(`document.querySelector('[data-studio-default="delete"]')?.value === 'missing.delete'`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "A project override is shared with another editor and does not affect a sibling project",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url, project, by, session } = await workspace(t, ["Ready"], "Shared Studio settings");
    const { server, origin } = page;
    const db = await thingsStore(server.host, ctx);
    const other = await db.makeWorkspace(
      { workspace: db.pi, kind: Project.name, name: "Other", input: { folder: server.home }, by },
      ctx,
    );
    writeFileSync(
      resolve(server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "local.studio.defaults": {
            value: { sessions: { createAction: "missing.create", deleteAction: "missing.delete" } },
          },
        },
      }),
      { mode: 0o600 },
    );
    await page.open(url);
    const picker = `[data-studio-method="${project}"]`;
    const chooser = `document.querySelector('${picker}')`;
    const add = `document.querySelector('[data-studio-add="${project}"]')`;
    await b.wait(`${add}?.disabled`);
    await openMethods(b, db, project);
    await b.wait(`${chooser}?.value === ':inherit'`);
    const reader = await person(server, { name: "Collaborator", in: [project, other], role: "editor" }, ctx);
    const second = await Browser.start();
    t.after(() => second.close());
    await second.size(DESKTOP);
    const issued = await server.host.root(
      async (context) =>
        (await context.get(SignIns, {})).issue(
          {
            person: reader.person,
            name: reader.name,
            provider: "test",
            subject: reader.person,
            label: "second browser",
            kind: "browser",
          },
          context,
        ),
      ctx,
    );
    await second.open(origin + "/_pi-roam/signed-in");
    await second.evaluate(
      `localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)},${JSON.stringify(issued.token)})`,
    );
    await second.open(origin + `/w/${db.pi}/${project}?app=local.studio.app`);
    await second.wait(`${add}?.disabled`);
    await openMethods(second, db, project);
    const deletion = `[data-studio-project-delete="${project}"]`;
    await second.wait(
      `${chooser}?.disabled && document.querySelector('${deletion}')?.selectedOptions[0]?.textContent.includes('Selected action unavailable')`,
    );
    await setMethod(b, picker, "");
    await second.wait(`${chooser}?.disabled && ${chooser}.value === ''`);
    await second.open(origin + url);
    await second.wait(`${add}?.matches(':enabled')`);
    await second.click(`[data-studio-more="${session}"]`);
    await second.wait(`!!document.querySelector('[data-studio-action="missing.delete"]')`);
    await second.open(origin + `/w/${db.pi}/${other}?app=local.studio.app`);
    await second.wait(`document.querySelector('[data-studio-add="${other}"]')?.disabled`);
    await second.open(origin + url);
    await second.wait(`${add}?.matches(':enabled')`);
    await setMethod(b, picker, ":inherit");
    await second.wait(`${add}?.disabled`);
    // Changes from another browser invalidate a pending Standard confirmation.
    await setMethod(b, deletion, "");
    await second.click(`[data-studio-more="${session}"]`);
    await second.wait(`document.querySelector('[data-studio-action="delete"]')?.checkVisibility()`);
    await second.click('[data-studio-action="delete"]');
    const dialog = `document.querySelector('[data-studio-delete="${session}"]')`;
    await second.wait(`${dialog}?.checkVisibility()`);
    await setMethod(b, deletion, ":inherit");
    await second.wait(`!${dialog}`);
    await setMethod(b, deletion, "");

    assert.equal(await second.evaluate(`!!${dialog}`), false);
    // Hide the override alone, leaving the editor's project Move permission intact.
    await page.open(url);
    await openMethods(b, db);
    await setMethod(b, '[data-studio-default="delete"]', "");
    const override = (await db.placesIn(project, ctx)).find(
      (row) => row.kind === "local.studio.project-defaults",
    );
    assert.ok(override);
    await db.setRole(
      {
        workspace: project,
        thing: override.thing,
        party: { kind: "person", person: reader.person },
        role: "none",
        source: { kind: "manual" },
        by,
      },
      ctx,
    );

    await second.click(`[data-studio-more="${session}"]`);
    await second.wait(
      `document.querySelector('[data-studio-action="delete"]')?.matches('[aria-disabled="true"], :disabled, [data-disabled]')`,
    );
    assert.ok(await db.workspace(session, ctx));
    assert.deepEqual(server.pageErrors, []);
  },
);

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
    const confirm = "[data-things-confirm-go]";
    await visible("[data-message]");
    await visible(row(second));
    await b.evaluate(
      `document.querySelector('${row(third)}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`,
    );
    await pick(third, "delete");
    await visible(`[data-studio-delete="${third}"]`);
    await b.wait(`document.querySelector('[data-studio-delete]').innerText.includes('Remove this session')`);
    await b.click("[data-things-confirm-cancel]");
    await absent("[data-studio-delete]");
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
    await pick(third, "delete");
    await visible(confirm);
    await b.click(confirm);
    await absent(row(third));
    await visible(row(session) + "[aria-current]");
    await b.click(row(second));
    await visible(row(second) + "[aria-current]");
    await b.click(menu(second));
    await pick(second, "delete");
    await visible(confirm);
    await b.click(confirm);
    await absent(row(second));
    await absent(`[data-studio-tab="${second}"]`);
    await visible(row(session) + "[aria-current]");
    const desktopRow = await b.box(row(session));
    await b.size(PHONE);
    await visible("[data-studio][data-phone]");
    await b.click("[data-studio-toggle]");
    await visible(menu(session));
    // Compact desktop spacing must not shrink the phone's touch targets.
    const phoneRow = await b.box(row(session));
    assert.ok(phoneRow.height > desktopRow.height && phoneRow.height >= 44);
    const more = await b.box(menu(session));
    assert.ok(more.width >= 32 && more.height >= 32);
    await b.click(menu(session));
    await pick(session, "archive");
    await visible(confirm);
    await b.click(confirm);
    await absent(row(session));
    await visible("[data-studio-empty]");
    await visible("[data-studio-archive]");
    await b.click("[data-studio-archive]");
    const archived = `[data-studio-archived="${session}"]`;
    await visible(archived + " button");
    const search = '[data-studio-sidebar] input[type="search"]';
    await b.wait(`document.activeElement.matches('${search}')`);
    await b.call("Input.insertText", { text: "missing" });
    await absent(archived);
    await b.evaluate(`document.querySelector('${search}').select()`);
    await b.call("Input.insertText", { text: "studio" });
    await visible(archived + " button");
    await b.click(archived + " button");
    await absent(archived);
    await visible(search);
    await b.wait(`document.activeElement.matches('${search}')`);
    await b.wait(`document.querySelector('[data-studio-archive] small').textContent === '0'`);
    await b.wait(`document.querySelector('[data-studio-regular] small').textContent === '1'`);
    await b.click("[data-studio-regular]");
    await visible(row(session));
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Archive search finds older sessions across pages and Escape clears the filter",
  { skip: BROWSER_SKIP, timeout: 120000 },
  async (t) => {
    const { page, b, by, project, url } = await workspace(t, ["ok"]);
    const db = await thingsStore(page.server.host, ctx);
    // The archive is newest first, 50 per page.
    const make = (name) =>
      db.makeWorkspace({ workspace: project, kind: SessionWorkspace.name, name, input: {}, by }, ctx);
    const older = await make("Older note");
    const ids = [older];
    for (let i = 0; i < 50; i++) ids.push(await make(`Recent ${i}`));
    for (const id of ids) await db.setArchived({ parent: project, workspace: id, archived: true }, ctx);
    await page.open(url);
    await b.wait(`document.querySelector('[data-studio-archive] small')?.textContent === '50+'`);
    await b.click("[data-studio-archive]");
    const olderRow = `[data-studio-archived="${older}"]`;
    await b.wait(`document.activeElement.type === 'search'`);
    assert.equal(await b.evaluate(`!!document.querySelector('${olderRow}')`), false);
    await b.call("Input.insertText", { text: "OLDER" });
    await b.wait(`document.querySelector('${olderRow}')?.checkVisibility()`);
    assert.equal(await b.evaluate(`document.querySelectorAll('[data-studio-archived]').length`), 1);
    for (const type of ["keyDown", "keyUp"])
      await b.call("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    await b.wait(`document.querySelectorAll('[data-studio-archived]').length === 51`);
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
            "local.studio.defaults": {
              value: {
                sidebar: { width, lowerHeight: 35, collapsed: false },
                sessions: { showBranches: false },
                layout,
                activityBar: { order: ["pi.terminals.pane", "pi.files.pane"], hidden: ["pi.vcs.changes"] },
                icons: { "pi.files.pane": "branch" },
              },
            },
          },
        }),
        { mode: 0o600 },
      );
    configure(311, { filer: "pi.files.pane", right: ["pi.vcs.changes"] });
    await page.open(url);
    const width = `document.querySelector('[data-studio-sidebar] [role="separator"][aria-orientation="vertical"]')?.getAttribute('aria-valuenow')`;
    await b.wait(`${width}==='311'`);
    await b.wait(`document.querySelector('[data-studio-tool]')?.dataset.studioTool==='pi.terminals.pane'`);
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool="pi.vcs.changes"]')`), false);
    await b.wait(`document.querySelector('[data-studio-lower]')?.style.flexBasis==='35%'`);
    const customize = 'button[aria-label="Customize layout"]';
    await b.click(customize);
    await b.click("[data-studio-disclosure=icons]");
    const glyph = `document.querySelector('[data-studio-tool="pi.files.pane"] svg').innerHTML`;
    const selectIcon = (value) => chooseLayout(b, "icon:pi.files.pane", value);
    await b.wait(
      `document.querySelector('[data-studio-picker="icon:pi.files.pane"]')?.textContent.includes('Branch')`,
    );
    const inherited = JSON.stringify(await b.evaluate(glyph));
    await selectIcon("folder");
    await b.wait(`${glyph} !== ${inherited}`);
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
    configure(277, { right: ["pi.files.pane"] });
    await page.open(url);
    await b.wait(`${width}==='327'`);
    await b.click(customize);
    await b.click("[data-studio-reset]");
    await b.wait(`${width}==='277'`);
    await b.wait(`!!document.querySelector('[data-studio-assigned="pi.files.pane"]')`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

for (const viewport of [DESKTOP, PHONE, { ...PHONE, width: 844, height: 390 }])
  test(
    `Floating assignment retains Btw between composer launches (${viewport.width})`,
    { skip: BROWSER_SKIP, timeout: 90000 },
    async (t) => {
      const btw = stagePlugin(resolve(import.meta.dirname, "../../btw"));
      const { page, b, url } = await workspace(
        t,
        ["main reply", "side reply"],
        "Changes pi.json",
        [btw],
        viewport,
      );
      writeFileSync(
        resolve(page.server.dataDir, "pi.json"),
        JSON.stringify({
          kinds: { "local.studio.defaults": { value: { layout: { floating: ["local.btw.pane"] } } } },
        }),
        { mode: 0o600 },
      );
      await page.open(url);
      await b.wait('!!document.querySelector("[data-message]")');
      await b.type("[data-message]", "hello");
      if (viewport.phone) await b.click("[data-composer-send]");
      else await b.enter();
      await b.wait('document.body.innerText.includes("main reply")');
      const launch = 'button[title="ちょっと質問"]';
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
        const submit = '[data-btw] button[aria-label="送信"]';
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
      await b.type(input, "draft");
      if (narrow) {
        await b.wait(`document.querySelector('[data-studio-back]')?.checkVisibility()`);
        assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-floating]')`), false);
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
      await b.click('[aria-label="Hide floating panel"]');
      await b.wait(`!document.querySelector('[data-studio-floating]')`);
      await b.click(viewport.phone ? launch : '[data-studio-edge="floating"]');
      await b.wait('document.body.innerText.includes("side reply")');
      if (!viewport.phone) {
        await b.click("[data-studio-floating] [data-studio-add-view]");
        await b.click('[data-studio-pick="pi.debug.session-info"]');
        await b.wait(
          `!!document.querySelector('[data-studio-floating] [data-pane-tab="side:pi.debug.session-info"]')`,
        );
        await b.click('[data-pane-close="side:pi.debug.session-info"]');
        await b.wait('document.body.innerText.includes("side reply")');
        await b.click('[data-pane-close="side:local.btw.pane"]');
        await b.wait(`!!document.querySelector('[data-studio-edge="floating"]:disabled')`);
      }
      assert.deepEqual(page.server.pageErrors, []);
    },
  );

test(
  "Restoring a visible Btw pane does not focus it; explicit launches still do",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const btw = stagePlugin(resolve(import.meta.dirname, "../../btw"));
    const { page, b, url } = await workspace(t, ["Ready"], "Changes pi.json", [btw]);
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: { "local.studio.defaults": { value: { layout: { right: ["local.btw.pane"] } } } },
      }),
      { mode: 0o600 },
    );
    const launch = 'button[title="ちょっと質問"]';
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
    await b.click('[data-btw] button[aria-label="新しい質問"]');
    await b.wait(`document.querySelectorAll('[data-btw-input]').length===2 && ${focused}`);
    assert.deepEqual(page.server.pageErrors, []);
  },
);

test(
  "Floating panel routes Filer opens and limits pane shortcuts to the visible layout",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["Ready"], "Changes pi.json", [
      resolve(import.meta.dirname, "fixtures/floating"),
    ]);
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "local.studio.defaults": {
            value: {
              layout: {
                filer: "pi.files.pane",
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
    const filer = "[data-studio-lower-body]";
    const info = '[data-pane-tab="side:pi.debug.session-info"]';
    const closed = `!document.querySelector('[data-studio-floating]')`;
    await page.open(url);
    await visible(launch);
    await visible(filer);
    await b.click('[data-studio-tool="pi.files.pane"]');
    await b.wait(`document.querySelector('${filer}').hidden`);
    await b.click('[data-studio-tool="pi.debug.session-info"]');
    await visible(info);
    await b.click(launch);
    await visible("[data-studio-floating] [data-launch-background]");
    await b.click("[data-launch-background]");
    assert.equal(await b.evaluate(`document.querySelector('${filer}').hidden`), true);
    await b.click("[data-launch-filer]");
    await b.wait(closed);
    await visible(filer);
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
    // not receive this key while the floating layout is open.
    const left = ["ArrowLeft", "ArrowLeft", 37, 0];
    const close = ["w", "KeyW", 87, 0];
    await shortcut(left);
    await visible("[data-studio-floating] [data-launch-background]");
    await b.click("[data-launch-background]");
    await shortcut(close);
    await b.wait(closed);
    await b.wait(`!!document.querySelector('[data-studio-edge="floating"]:disabled')`);
    await visible(info);
    await b.click(info);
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
    const { page, b, url } = await workspace(t, ["ok"], undefined, [], PHONE);
    for (const name of ["alpha.txt", "beta.txt", "gamma.txt"])
      writeFileSync(resolve(page.server.home, name), name);
    const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
    const filer = '[data-studio-filer="pi.files.pane"]';
    const tabs = '[data-studio-sheet="tabs"]';
    const openFile = async (name) => {
      await b.click(filer);
      const file = `[data-files-entry="${name}"]`;
      await visible(file);
      await b.click(file);
      await visible("[data-files-pane-file]");
      await b.wait(`!!document.querySelector('[data-studio-sidebar][hidden]')`);
      await b.wait(
        `document.querySelector('[data-files-pane-file]')?.dataset.filesPaneFile.endsWith('${name}')`,
      );
    };
    await page.open(url);
    await visible(filer);
    await visible("[data-message]");
    await b.type("[data-message]", "mobile draft");
    await openFile("alpha.txt");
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
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool="pi.files.pane"]')`), false);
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
    assert.ok(rect.width >= 24 && rect.height >= 24 && rect.x + rect.width <= (await b.box(tabs)).x + 1);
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
  "Phone uses the configured Filer and activity bar, not a hardcoded Files drawer",
  { skip: BROWSER_SKIP, timeout: 90000 },
  async (t) => {
    const { page, b, url } = await workspace(t, ["ok"], "Changes pi.json", [], { ...PHONE, width: 320 });
    writeFileSync(
      resolve(page.server.dataDir, "pi.json"),
      JSON.stringify({
        kinds: {
          "local.studio.defaults": {
            value: {
              layout: { filer: "pi.terminals.pane" },
              activityBar: { order: ["pi.debug.session-info"], hidden: ["pi.vcs.changes"] },
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    await page.open(url);
    const drawer = '[data-studio-filer="pi.terminals.pane"]';
    await b.click(drawer);
    await b.wait(
      `document.querySelector('[data-studio-drawer-view] [data-terminals-new]')?.checkVisibility()`,
    );
    await b.click("[data-studio-toggle]");
    await b.wait(`document.querySelector('[data-studio-global-settings]')?.checkVisibility()`);
    await b.click("[data-studio-toggle]");
    await b.click('[data-studio-sheet="views"]');
    await b.wait(`document.querySelector('[data-studio-tool="pi.files.pane"]')?.checkVisibility()`);
    assert.equal(
      await b.evaluate(`document.querySelector('[data-studio-tool]').dataset.studioTool`),
      "pi.debug.session-info",
    );
    assert.equal(
      await b.evaluate(`!!document.querySelector('[data-studio-tool="pi.terminals.pane"]')`),
      false,
    );
    assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool="pi.vcs.changes"]')`), false);
    // The sheet slides up and resizes as the session's things load.
    await b.wait(`(()=>{const row=document.querySelector('[data-studio-disclosure=more]');
      const box=row?.getBoundingClientRect();return box && row.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)) && !row.closest('[data-studio-list]').getAnimations().length})()`);
    await b.click("[data-studio-disclosure=more]");
    await b.wait(`document.querySelector('[data-studio-tool="pi.vcs.changes"]')?.checkVisibility()`);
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
    assert.equal(strip.height, 36);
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
      drawer,
      "[data-studio-back]",
      '[data-studio-sheet="tabs"]',
      '[data-studio-sheet="views"]',
    ]) {
      const rect = await b.box(target);
      assert.ok(
        rect.x >= 0 &&
          rect.x + rect.width <= 320 &&
          rect.width >= 24 &&
          rect.y >= strip.y &&
          rect.height >= 24 &&
          rect.y + rect.height <= strip.y + strip.height,
        JSON.stringify(rect),
      );
    }
    await b.evaluate(`document.querySelector('[data-title-bar-slot="end"]').style.minWidth=''`);
    // Personal overrides can be changed on a phone without touching
    // the desktop-only split and floating destinations.
    await b.click("[data-studio-toggle]");
    await b.click('button[aria-label="Customize layout"]');
    await chooseLayout(b, "filer", "");
    await b.wait(`!document.querySelector('[data-studio-filer]')`);
    await b.click("[data-studio-reset]");
    await b.wait(`!!document.querySelector('${drawer}')`);
    await b.click("[data-studio-disclosure=shortcuts]");
    await b.wait(`document.querySelector('[aria-label="Move down: Files"]')?.checkVisibility()`);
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
    const lower = '[data-studio-lower="local.explorer.tree"]';
    await page.open(url);
    await visible(lower);
    await visible('[data-studio-tool="local.changes.navigator"]');
    assert.equal(
      await b.evaluate(
        `!!document.querySelector('[data-studio-tool="pi.files.pane"],[data-studio-tool="pi.vcs.changes"]')`,
      ),
      false,
    );
    await b.click('[aria-label="Customize layout"]');
    await visible('[data-studio-assigned="local.btw.pane"]');
    await closeLayout(b);
    await b.call("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    await b.size(PHONE);
    await visible('[data-studio-filer="local.explorer.tree"]');
    await b.click('[data-studio-sheet="views"]');
    await visible('[data-studio-tool="local.changes.navigator"]');
    assert.equal(
      await b.evaluate(
        `!!document.querySelector('[data-studio-tool="local.explorer.tree"],[data-studio-tool="pi.files.pane"]')`,
      ),
      false,
    );
    await b.escape();
    await b.wait(`!document.querySelector('[data-studio-list="views"]')`);
    await b.click('[data-studio-filer="local.explorer.tree"]');
    await visible("[data-studio-drawer-view] [data-explorer]");
    assert.deepEqual(page.server.pageErrors, []);
  },
);
