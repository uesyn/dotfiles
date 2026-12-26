import assert from "node:assert/strict";
import { test } from "node:test";
import { selectShortcuts } from "../shortcuts.ts";
import { initial as settings } from "../settings.ts";

const files = { slot: "side", opens: "menu", part: "pi.files.pane" };
const changes = { slot: "side", opens: "menu", part: "pi.vcs.changes" };
const bar = { slot: "side", opens: "open", part: "local.view-shortcuts.bar" };
const parts = [{ slot: "header", part: "info" }, files, bar, changes];

test("default: menu views in registry order, native icons only", () => {
  assert.equal(settings.showOnMobile, true);
  assert.equal(settings.showIcons, true);
  assert.equal(settings.showLabels, false);
  assert.deepEqual(selectShortcuts(parts, settings.shortcutItems), [
    { entry: files, icon: null },
    { entry: changes, icon: null },
  ]);
});

test("explicit order, icon overrides and unavailable parts", () => {
  assert.deepEqual(
    selectShortcuts(parts, [
      { part: changes.part, icon: "Δ" },
      { part: bar.part },
      { part: "missing" },
      { part: files.part, icon: null },
    ]),
    [
      { entry: changes, icon: "Δ" },
      { entry: files, icon: null },
    ],
  );
  assert.deepEqual(selectShortcuts(parts, []), []);
});

test("default icons apply to automatic and ordered lists; explicit icons win", () => {
  const threads = { ...changes, part: "local.threads.changes" };
  const extra = { ...files, part: "example.plugin.pane" };
  const views = [threads, files, extra];
  const icons = { [extra.part]: "★", [threads.part]: "💬" };
  assert.deepEqual(
    selectShortcuts(views, null, icons).map((x) => x.icon),
    ["💬", null, "★"],
  );
  assert.deepEqual(
    selectShortcuts(
      views,
      [
        { part: extra.part, icon: null },
        { part: threads.part, icon: "T" },
      ],
      icons,
    ).map((x) => x.icon),
    ["★", "T"],
  );
  assert.equal(selectShortcuts(views, null, { [threads.part]: null })[0].icon, null);
  assert.equal(selectShortcuts(views, null, { [threads.part]: "🧵" })[0].icon, "🧵");
});
