import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1/server";
import { files, explorer, vcs, moveTool, resolveLayout, revealExplorer } from "../view-preferences.ts";
import { iconNames, PersonalSettings, Preferences } from "../defaults.ts";

test("Activity icons work as defaults and personal overrides; only people can request native", () => {
  assert.equal(new Set(iconNames).size, 46);
  for (const icon of [...iconNames, "native", "unknown"]) {
    const value = { icons: { "optional.plugin.view": icon } };
    assert.equal(checkValue(Preferences, value) === undefined, icon !== "native" && icon !== "unknown", icon);
    assert.equal(checkValue(PersonalSettings.schema, value) === undefined, icon !== "unknown", icon);
  }
});

test("Studio defaults allow partial settings and unavailable view IDs", () => {
  for (const value of [
    {},
    { sidebar: { width: 192, lowerHeight: 80 } },
    { sessions: { showBranches: false } },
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

test("Only Explorer can be assigned to Filer", () => {
  const mounted = [files, explorer, vcs];
  for (const filer of [files, vcs, "pi.terminals.pane"]) {
    assert.equal(resolveLayout({ filer }, inherit, mounted).left, "");
    assert.equal(resolveLayout({}, { ...inherit, filer }, mounted).left, "");
  }
  for (const filer of [null, ""]) assert.equal(resolveLayout({ filer }, inherit, mounted).left, "");
  assert.equal(resolveLayout({}, inherit, [files]).left, "");
});

test("only edited zones stop inheriting; personal views outrank every global zone", () => {
  const personal = { ...inherit, bottom: [explorer, "terminal"], below: [] };
  const global = { filer: explorer, center: ["terminal", "docs"], right: ["inbox", "docs"], below: ["info"] };
  assert.deepEqual(resolveLayout(global, personal, [explorer]), {
    left: "",
    choices: { center: ["docs"], right: ["inbox"], below: [], bottom: [explorer, "terminal"], floating: [] },
  });
  assert.deepEqual(resolveLayout({ ...global, right: ["other"] }, personal, [explorer]).choices.right, [
    "other",
  ]);
});

test("moving shortcuts preserves unavailable plugin positions and appends unranked tools", () => {
  const ranked = ["files", "worktrees", "inbox", "terminal"];
  const mounted = ["files", "inbox", "terminal", "new"];
  const moved = moveTool(ranked, mounted, 0, 1);
  assert.deepEqual(moved, ["inbox", "worktrees", "files", "terminal", "new"]);
  assert.deepEqual(moveTool(moved, ["inbox", "files", "terminal", "new"], 1, -1), [...ranked, "new"]);
});

test("live Workbench and Btw suggestions never displace explicit choices", () => {
  const btw = "uesyn.btw.pane";
  const all = [files, vcs, explorer, btw];
  const initial = resolveLayout({}, inherit, all);
  assert.equal(initial.left, explorer);
  assert.deepEqual(initial.choices.right, []);
  assert.deepEqual(initial.choices.floating, [btw]);
  const stock = resolveLayout({ below: ["info"] }, inherit, [files, vcs]);
  assert.equal(stock.left, "");
  assert.deepEqual(stock.choices.right, []);
  assert.deepEqual(stock.choices.floating, []);
  assert.equal(resolveLayout({ filer: null }, inherit, all).left, "");
  assert.equal(resolveLayout({ filer: explorer }, inherit, all).left, explorer);
  assert.equal(resolveLayout({}, { ...inherit, filer: "" }, all).left, "");
  assert.equal(resolveLayout({}, { ...inherit, filer: explorer }, [files]).left, explorer);
  const moved = resolveLayout({}, { ...inherit, center: [explorer, btw] }, all);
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

test("Explorer only substitutes for Files at the current conversation start", () => {
  const root = { machine: "local", folder: "/project" };
  const spot = { machine: root.machine, path: root.folder };
  assert.ok(revealExplorer(undefined, "1", null));
  assert.ok(revealExplorer({ conversation: "1" }, "1", root));
  assert.ok(revealExplorer({ conversation: "1", spot }, "1", root));
  assert.equal(revealExplorer({ conversation: "1", spot }, "1", null), false);
  assert.equal(revealExplorer({ conversation: "2", spot }, "1", root), false);
  assert.ok(revealExplorer({ spot }, "1", root));
  assert.ok(revealExplorer({}, "1", root));
  assert.equal(revealExplorer({ spot }, "1", null), false);
  for (const other of [{ ...spot, machine: "remote" }, { ...spot, path: "/other" }]) {
    assert.equal(revealExplorer({ conversation: "1", spot: other }, "1", root), false);
    assert.equal(revealExplorer({ spot: other }, "1", root), false);
  }
});
