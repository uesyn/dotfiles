import assert from "node:assert/strict";
import { test } from "node:test";
import { groupOf, panesOf, zoomedGroup } from "@earendil-works/pi-roam/v1/web/layout";
import {
  arrange,
  chat,
  close,
  find,
  hidden,
  initial,
  open,
  parseLayout,
  pin,
  selectMobile,
  toggleMobilePin,
  regions,
  route,
  show,
  toggle,
} from "../panels.ts";
const side = (part) => ({ part, tabs: "one" });
const files = side("files"),
  changes = side("changes"),
  terminal = side("term"),
  info = side("info");
const file = { part: "file", tabs: "each" };
const ids = (l, p) => find(l, p).pane;
function valid(l) {
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(l))), l);
  assert.equal(l.views.length + 1, panesOf(l.tree).length);
  assert.ok(!hidden(l, l.focus));
}
test("Empty edges cannot be toggled, even after closing the last tab", () => {
  for (const edge of ["right", "bottom"]) {
    assert.equal(toggle(initial, edge), initial);
    const l = open(initial, changes, edge);
    const empty = close(toggle(l, edge), [ids(l, changes)]);
    assert.deepEqual(empty.folded, []);
    assert.equal(toggle(empty, edge), empty);
    valid(empty);
  }
});
for (const first of ["bottom", "right"])
  test(`Create ${first} first: fold without losing topology, tabs, sizes or selection`, () => {
    let l = first === "bottom" ? open(initial, terminal, "bottom") : initial;
    l = open(open(l, info, "right"), files, "right");
    l = open(l, changes, "below");
    if (first === "right") l = open(l, terminal, "bottom");
    const { right, bottom } = regions(l.tree);
    assert.equal(right.length, 2);
    assert.equal(bottom.length, 1);
    assert.equal(right[0].active, ids(l, files));
    assert.equal(l.tree.direction, "row");
    assert.equal(l.tree.children[1].direction, "column");
    l = arrange(l, {
      kind: "resize",
      first: groupOf(l.tree, chat).paneGroup,
      second: right[0].paneGroup,
      direction: "row",
      share: 0.59,
    });
    l = show(l, ids(l, info));
    const saved = l.tree;
    for (const e of ["right", "bottom", "bottom", "right"]) {
      l = toggle(l, e);
      valid(l);
      assert.deepEqual(l.tree, saved);
    }
    l = close(l, [chat, ids(l, files), ids(l, info)]);
    valid(l);
    assert.equal(regions(l.tree).right.length, 1);
    l = toggle(toggle(l, "right"), "right");
    assert.equal(find(l, files), undefined);
    l = open(l, files, "right");
    assert.equal(regions(l.tree).right[1].active, ids(l, changes));
    valid(l);
  });
test("A manual move supersedes the default, and zoom and folds yield to explicit open", () => {
  let l = open(open(initial, terminal, "bottom"), files, "right");
  const id = ids(l, files);
  l = arrange(l, {
    kind: "move",
    pane: id,
    paneGroup: groupOf(l.tree, ids(l, terminal)).paneGroup,
    before: null,
  });
  l = toggle(l, "bottom");
  assert.ok(hidden(l, id));
  l = arrange(l, { kind: "zoom", pane: chat });
  assert.ok(zoomedGroup(l.tree));
  l = open(l, files, "right");
  assert.equal(zoomedGroup(l.tree), undefined);
  assert.equal(regions(l.tree).right.length, 0);
  assert.equal(l.focus, id);
  valid(l);
});
test("Pending tabs replace, keep, follow routes and return to the previous central tab", () => {
  let l = open(initial, info, "center");
  const pending = (piece) => open(l, file, "center", { pending: true }, [piece]);
  l = pending("a");
  l = pending("b");
  assert.equal(l.views.length, 2);
  assert.equal(find(l, file, ["a"]), undefined);
  valid(l);
  l = close(l, [l.focus]);
  assert.equal(l.focus, ids(l, info));
  l = pending("b");
  const kept = l.focus;
  l = arrange(l, { kind: "keep", pane: kept });
  l = pending("c");
  assert.equal(l.views.length, 3);
  l = route(l, kept, ["d"]);
  l = pending("d");
  assert.equal(l.focus, kept);
  valid(l);
});
test("Background opens and singleton route changes do not steal focus or uncover folded views", () => {
  let l = open(initial, terminal, "bottom");
  l = toggle(l, "bottom");
  const passive = { focus: false };
  l = open(l, terminal, "right", passive, ["2"]);
  l = open(l, "thing-id", "center", passive);
  assert.equal(l.focus, chat);
  assert.equal(groupOf(l.tree, chat).active, chat);
  assert.equal(l.views.length, 2);
  assert.deepEqual(find(l, terminal).piece, ["2"]);
  assert.ok(hidden(l, ids(l, terminal)));
  valid(l);
});
test("Reject damaged storage rather than passing invalid views to plugins", () => {
  const l = open(initial, files, "right");
  valid(l);
  for (const value of [
    null,
    {},
    { ...l, focus: "gone" },
    { ...l, views: [] },
    { ...l, views: l.views.concat(l.views) },
    { ...l, views: [{ ...l.views[0], piece: [0] }] },
    { ...l, tree: { ...initial.tree, pending: chat } },
    { ...l, folded: ["center"] },
  ])
    assert.equal(parseLayout(value), undefined);
});

test("Closing the focused group uses the selected neighbour, not its first hidden tab", () => {
  let l = open(open(initial, files, "right"), info, "right");
  l = open(l, terminal, "bottom");
  l = close(l, [ids(l, terminal)]);
  assert.equal(groupOf(l.tree, l.focus).active, l.focus);
  assert.equal(l.focus, ids(l, info));
  valid(l);
});

test("Floating groups are independent, retain tabs while hidden and restore closed", () => {
  const main = open(initial, changes, "right");
  let l = open(main, info, "floating", { focus: false });
  assert.equal(l.floating.visible, false);
  l = open(l, info, "right");
  assert.equal(l.floating.visible, true);
  assert.equal(l.views.length, 2);
  const group = groupOf(l.floating.tree, ids(l, info)).paneGroup;
  l = open(l, terminal, { floating: group });
  assert.equal(l.floating.focus, ids(l, terminal));
  assert.deepEqual(l.tree, main.tree);
  assert.equal(l.focus, main.focus);
  const hidden = toggle(l, "floating");
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(l))), hidden);
  assert.equal(parseLayout({ ...l, floating: { tree: l.tree, focus: l.focus } }), undefined);
  l = close(hidden, [ids(l, terminal)]);
  assert.equal(l.floating.focus, ids(l, info));
  assert.deepEqual(close(l, [ids(l, info)]), main);
});

test("Floating previews replace in place, restore the selected tab and respect keep and background opens", () => {
  const preview = (l, name) => open(l, file, "floating", { pending: true }, [name]);
  let l = preview(initial, "a");
  assert.equal(l.floating.tree.pending, l.floating.focus);
  l = preview(l, "b");
  assert.equal(l.views.length, 1);
  assert.deepEqual(close(l, [l.floating.focus]), initial);
  l = open(open(initial, info, "floating"), terminal, "floating");
  const previous = ids(l, info);
  l = show(l, previous);
  l = preview(preview(l, "a"), "b");
  assert.equal(find(l, file, ["a"]), undefined);
  const current = l.floating.focus;
  assert.equal(find(l, file, ["b"]).back, previous);
  assert.equal(close(l, [current]).floating.focus, previous);
  l = open(l, file, "floating", {}, ["b"]);
  assert.equal(l.floating.tree.pending, null);
  l = preview(l, "c");
  assert.ok(groupOf(l.floating.tree, current));
  const hidden = toggle(l, "floating");
  const passive = open(hidden, file, "floating", { focus: false, pending: true }, ["d"]);
  assert.equal(passive.floating.visible, false);
  assert.equal(passive.floating.focus, hidden.floating.focus);
  assert.equal(passive.floating.tree.pending, hidden.floating.tree.pending);
  assert.deepEqual(parseLayout(passive), passive);
});

test("Phone selection preserves desktop folds, focus and floating visibility", () => {
  const base = toggle(open(initial, terminal, "bottom"), "bottom");
  const term = ids(base, terminal);
  const selected = open(base, terminal, "bottom", {}, undefined, true);
  assert.deepEqual(selected, { ...base, mobile: [term] });
  const first = open(selected, file, "floating", { pending: true }, ["a"], true);
  assert.equal(first.floating.visible, false);
  const a = ids(first, file);
  const kept = pin(first, a);
  const second = open(kept, file, "floating", { pending: true }, ["b"], true);
  const b = find(second, file, ["b"]).pane;
  const third = open(second, file, "floating", { pending: true }, ["c"], true);
  const c = find(third, file, ["c"]).pane;
  assert.deepEqual(third.mobile, [c, a, term]);
  assert.equal(third.floating.focus, a);
  assert.deepEqual(third.tree, base.tree);
  assert.deepEqual(third.folded, base.folded);
  assert.equal(third.focus, chat);
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(third))), third);
  const read = selectMobile(third, a);
  assert.deepEqual(read.mobile, [a, c, term]);
  const closed = close(read, [a, b]);
  assert.deepEqual(closed.mobile, [c, term]);
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(closed))), closed);
});

test("Replacing the desktop's selected preview on a phone never leaves a stale focus", () => {
  for (const at of ["center", "floating"]) {
    const first = open(initial, file, at, { pending: true }, ["a"]);
    const second = open(first, file, at, { pending: true }, ["b"], true);
    const b = ids(second, file);
    assert.equal((second.floating ?? second).focus, b);
    assert.deepEqual(second.mobile, [b]);
    assert.ok(parseLayout(JSON.parse(JSON.stringify(second))));
  }
});

test("Phone shortcuts are ordered independently of recency and keep previews after unpinning", () => {
  for (const at of ["center", "floating"]) {
    const base = open(initial, terminal, "bottom");
    const a = open(base, file, at, { pending: true }, ["a"], true);
    const id = ids(a, file),
      term = ids(a, terminal);
    const fixed = toggleMobilePin(toggleMobilePin(a, id), term);
    const read = selectMobile(fixed, term);
    assert.deepEqual(read.mobilePins, [id, term]);
    assert.deepEqual(read.mobile, [term, id]);
    assert.equal(read.focus, base.focus);
    assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(read))), read);
    const released = toggleMobilePin(read, id);
    const next = open(released, file, at, { pending: true }, ["b"], true);
    assert.ok(find(next, file, ["a"]));
    assert.deepEqual(next.mobilePins, [term]);
    assert.deepEqual(close(next, [term]).mobilePins, []);
    assert.deepEqual(parseLayout({ ...a, mobilePins: [chat, term, term, id, "gone"] }).mobilePins, [term]);
    assert.equal(toggleMobilePin(a, chat), a);
  }
});

test("restoring retired navigation panes keeps unrelated tabs and pins", () => {
  let layout = open(initial, terminal, "bottom");
  const keep = ids(layout, terminal);
  const stock = side("pi.files.pane");
  layout = open(layout, stock, "right");
  layout = open(layout, side("pi.vcs.changes"), "floating");
  const restored = parseLayout({ ...layout, mobilePins: [ids(layout, stock), keep] });
  assert.deepEqual(
    restored.views.map((v) => v.pane),
    [keep],
  );
  assert.deepEqual(restored.mobilePins, [keep]);
  assert.equal(restored.floating, null);
  valid(restored);
});
