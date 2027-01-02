import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1/server";
import { files, vcs, moveTool, resolveLayout } from "../view-preferences.ts";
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
    { sidebar: { width: 192 } },
    { sessions: { showBranches: false } },
    { layout: { bottom: [] } },
    { layout: { floating: ["plugin.view"] } },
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

const inherit = { center: null, right: null, below: null, bottom: null, floating: null };

test("personal migration keeps unrelated overrides and removes the retired sidebar", () => {
  const before = { layout: { filer: "", below: ["info"] }, icons: { info: "native" } };
  const after = PersonalSettings.migrate(before, 1);
  assert.deepEqual(after, { layout: { below: ["info"] }, icons: before.icons });
  assert.equal(checkValue(PersonalSettings.schema, after), undefined);
});

test("only edited zones stop inheriting; personal views outrank every global zone", () => {
  const personal = { ...inherit, bottom: ["test.view", "terminal"], below: [] };
  const global = { center: ["terminal", "docs"], right: ["inbox", "docs"], below: ["info"] };
  assert.deepEqual(resolveLayout(global, personal, ["test.view"]), {
    center: ["docs"], right: ["inbox"], below: [], bottom: ["test.view", "terminal"], floating: [],
  });
  assert.deepEqual(resolveLayout({ ...global, right: ["other"] }, personal, ["test.view"]).right, [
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
  const all = [files, vcs, btw];
  const initial = resolveLayout({}, inherit, all);
  assert.deepEqual(initial.right, []);
  assert.deepEqual(initial.floating, [btw]);
  const stock = resolveLayout({ below: ["info"] }, inherit, [files, vcs]);
  assert.deepEqual(stock.right, []);
  assert.deepEqual(stock.floating, []);
  const moved = resolveLayout({}, { ...inherit, center: ["test.view", btw] }, all);
  assert.deepEqual(moved.floating, []);
  assert.deepEqual(moved.right, []);
  assert.deepEqual(resolveLayout({ right: [vcs] }, inherit, all).right, []);
  assert.deepEqual(resolveLayout({}, { ...inherit, floating: [], right: [] }, all), {
    center: [],
    right: [],
    below: [],
    bottom: [],
    floating: [],
  });
});
