import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1/server";
import { files, explorer, changes, vcs, moveTool, resolveLayout } from "../view-preferences.ts";
import { Preferences } from "../defaults.ts";

test("Studio defaults allow partial settings and unavailable view IDs", () => {
  for (const value of [
    {},
    { sidebar: { width: 192, lowerHeight: 80 } },
    { sessions: { showBranches: false } },
    { sessions: { showBranches: false, createAction: "unavailable.action", deleteAction: null } },
    { sessions: { deleteAction: "" } },
    { layout: { filer: "", bottom: [] } },
    { layout: { filer: null, floating: ["plugin.view"] } },
    { activityBar: { hidden: ["optional.plugin.view"] } },
    { icons: { "optional.plugin.view": "columns" } },
  ])
    assert.equal(checkValue(Preferences, value), undefined);
});

test("Studio defaults reject invalid dimensions, misplaced keys and unknown icons", () => {
  for (const value of [
    { sessions: { createAction: false } },
    { sessions: { deleteAction: "x".repeat(513) } },
    { sidebar: { width: 521 } },
    { sidebar: { lowerHeight: 19 } },
    { sidebar: { showBranches: false } },
    { layout: { right: "pi.files.pane" } },
    { activityBar: { icons: {} } },
    { icons: { "pi.files.pane": "unknown" } },
  ])
    assert.notEqual(checkValue(Preferences, value), undefined);
});

const inherit = { filer: null, center: null, right: null, below: null, bottom: null, floating: null };

test("Explorer is the only Filer, even with obsolete global or personal values", () => {
  const mounted = [files, explorer, changes, vcs];
  for (const filer of [files, changes, "pi.terminals.pane"]) {
    assert.equal(resolveLayout({ filer }, inherit, mounted).left, explorer);
    assert.equal(resolveLayout({}, { ...inherit, filer }, mounted).left, explorer);
  }
  for (const filer of [null, ""]) assert.equal(resolveLayout({ filer }, inherit, mounted).left, "");
  assert.equal(resolveLayout({}, inherit, [files]).left, "");
});

test("only edited zones stop inheriting; personal views outrank every global zone", () => {
  const personal = { ...inherit, bottom: [explorer, "terminal"], below: [] };
  const global = { filer: files, center: ["terminal", "docs"], right: [changes, "docs"], below: ["info"] };
  assert.deepEqual(resolveLayout(global, personal, [explorer]), {
    left: "",
    choices: { center: ["docs"], right: [changes], below: [], bottom: [explorer, "terminal"], floating: [] },
  });
  assert.deepEqual(resolveLayout({ ...global, right: ["other"] }, personal, [explorer]).choices.right, [
    "other",
  ]);
});

test("moving shortcuts preserves unavailable plugin positions and appends unranked tools", () => {
  const ranked = ["files", "worktrees", "changes", "terminal"];
  const mounted = ["files", "changes", "terminal", "new"];
  const moved = moveTool(ranked, mounted, 0, 1);
  assert.deepEqual(moved, ["changes", "worktrees", "files", "terminal", "new"]);
  assert.deepEqual(moveTool(moved, ["changes", "files", "terminal", "new"], 1, -1), [...ranked, "new"]);
});

test("live Workbench and Btw suggestions never displace explicit choices", () => {
  const btw = "local.btw.pane";
  const all = [files, vcs, explorer, changes, btw];
  const initial = resolveLayout({}, inherit, all);
  assert.equal(initial.left, explorer);
  assert.deepEqual(initial.choices.right, [changes]);
  assert.deepEqual(initial.choices.floating, [btw]);
  const stock = resolveLayout({ below: ["info"] }, inherit, [files, vcs]);
  assert.equal(stock.left, "");
  assert.deepEqual(stock.choices.right, []);
  assert.deepEqual(stock.choices.floating, []);
  assert.equal(resolveLayout({ filer: null }, inherit, all).left, "");
  assert.equal(resolveLayout({ filer: files }, inherit, all).left, explorer);
  assert.equal(resolveLayout({}, { ...inherit, filer: "" }, all).left, "");
  assert.equal(resolveLayout({}, { ...inherit, filer: explorer }, [files]).left, explorer);
  const moved = resolveLayout({}, { ...inherit, center: [explorer, changes, btw] }, all);
  assert.equal(moved.left, "");
  assert.deepEqual(moved.choices.floating, []);
  assert.deepEqual(moved.choices.right, []);
  assert.deepEqual(resolveLayout({ right: [vcs] }, inherit, all).choices.right, []);
  assert.deepEqual(resolveLayout({}, { ...inherit, floating: [], right: [] }, all).choices, {
    center: [],
    right: [],
    below: [],
    bottom: [],
    floating: [],
  });
});
