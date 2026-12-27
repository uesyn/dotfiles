import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1/server";
import { files, moveTool, resolveLayout } from "../view-preferences.ts";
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

test("explicit placement wins over the implicit Files filer", () => {
  assert.equal(resolveLayout({}, inherit).left, files);
  for (const filer of [null, ""]) assert.equal(resolveLayout({ filer }, inherit).left, "");
  const { left, choices } = resolveLayout({ right: [files] }, inherit);
  assert.equal(left, "");
  assert.deepEqual(choices.right, [files]);
});

test("only edited zones stop inheriting; personal views outrank every global zone", () => {
  const personal = { ...inherit, bottom: [files, "terminal"], below: [] };
  const global = { filer: files, center: ["terminal", "docs"], right: ["changes", "docs"], below: ["info"] };
  assert.deepEqual(resolveLayout(global, personal), {
    left: "",
    choices: { center: ["docs"], right: ["changes"], below: [], bottom: [files, "terminal"], floating: [] },
  });
  assert.deepEqual(resolveLayout({ ...global, right: ["other"] }, personal).choices.right, ["other"]);
  assert.equal(resolveLayout({ filer: "changes" }, { ...inherit, filer: "" }).left, "");
});

test("moving shortcuts preserves unavailable plugin positions and appends unranked tools", () => {
  const ranked = ["files", "worktrees", "changes", "terminal"];
  const mounted = ["files", "changes", "terminal", "new"];
  const moved = moveTool(ranked, mounted, 0, 1);
  assert.deepEqual(moved, ["changes", "worktrees", "files", "terminal", "new"]);
  assert.deepEqual(moveTool(moved, ["changes", "files", "terminal", "new"], 1, -1), [...ranked, "new"]);
});
