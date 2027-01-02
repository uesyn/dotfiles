import assert from "node:assert/strict";
import { test } from "node:test";
import { groupOf, panesOf, zoomedGroup } from "@earendil-works/pi-roam/v1/web/layout";
import {
  applyCenter,
  arrange,
  chat,
  close,
  find,
  foldHandles,
  hidden,
  hideTerminal,
  initial,
  open,
  parseLayout,
  dismissDialog,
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
test("Restoring an old session removes only the retired Explorer pane", () => {
  const base = open(initial, terminal, "bottom");
  const old = open(base, side("uesyn.explorer.tree"), "right");
  const restored = parseLayout(old);
  valid(restored);
  assert.deepEqual(restored.views, base.views);
});
test("Empty edges cannot be toggled, even after closing the last tab", () => {
  assert.deepEqual(foldHandles(initial), []);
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
    const handle = (layout, edge) => foldHandles(layout).find((h) => h.edge === edge);
    assert.equal(handle(l, "right").x, 0.59);
    assert.equal(handle(l, "bottom").x, 0.59 / 2);
    const folded = toggle(l, "right");
    assert.equal(handle(folded, "right").x, 1);
    assert.equal(handle(folded, "bottom").x, 0.5);
    assert.equal(handle(toggle(folded, "bottom"), "bottom").y, 1);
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
  assert.deepEqual(foldHandles(l), []);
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

test("Dialogs switch independently, dismiss without losing routes and restore closed", () => {
  const main = open(initial, changes, "right");
  let l = open(main, info, "floating", { focus: false }, ["first"]);
  assert.equal(l.activeDialog, null);
  l = open(l, info, "floating");
  const first = ids(l, info);
  assert.equal(l.activeDialog, first);
  l = open(l, terminal, "floating", { focus: false }, ["second"]);
  assert.equal(l.activeDialog, first);
  l = open(l, terminal, "floating");
  const second = ids(l, terminal);
  assert.equal(l.activeDialog, second);
  assert.deepEqual(l.tree, main.tree);
  assert.equal(l.focus, main.focus);
  const dismissed = dismissDialog(l);
  assert.equal(dismissed.activeDialog, null);
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(l))), dismissed);
  l = open(dismissed, info, "floating");
  assert.equal(l.activeDialog, first);
  assert.deepEqual(find(l, info).piece, ["first"]);
  assert.deepEqual(find(l, terminal).piece, ["second"]);
  assert.deepEqual(show(l, main.focus), dismissed);
  assert.deepEqual(close(l, [first, second]), main);
});

test("Dismissed dialogs dock as tabs without losing their route", () => {
  const main = open(initial, changes, "right");
  const dialog = open(main, info, "floating", { focus: false }, ["info"]);
  const docked = open(dialog, info, "bottom");
  assert.equal(docked.focus, ids(docked, info));
  assert.deepEqual(find(docked, info).piece, ["info"]);
  valid(docked);
});

test("Phone opens dialog tools inline without changing the desktop grid", () => {
  const base = toggle(open(initial, terminal, "bottom"), "bottom");
  const term = ids(base, terminal);
  const selected = open(base, terminal, "bottom", {}, undefined, true);
  assert.deepEqual(selected, { ...base, mobile: [term] });
  const first = open(selected, info, "floating", {}, undefined, true);
  const a = ids(first, info);
  const second = open(first, changes, "floating", {}, undefined, true);
  const b = ids(second, changes);
  assert.equal(second.activeDialog, null);
  assert.deepEqual(second.mobile, [b, a, term]);
  assert.deepEqual(second.tree, base.tree);
  assert.deepEqual(second.folded, base.folded);
  assert.equal(second.focus, chat);
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(second))), second);
  const read = selectMobile(second, a);
  assert.deepEqual(read.mobile, [a, b, term]);
  const pinned = toggleMobilePin(read, a);
  assert.deepEqual(parseLayout(pinned).mobilePins, [a]);
  assert.deepEqual(close(pinned, [a]).mobile, [b, term]);
});

test("Replacing the desktop's selected preview on a phone never leaves a stale focus", () => {
  const first = open(initial, file, "center", { pending: true }, ["a"]);
  const second = open(first, file, "center", { pending: true }, ["b"], true);
  const b = ids(second, file);
  assert.equal(second.focus, b);
  assert.deepEqual(second.mobile, [b]);
  assert.ok(parseLayout(JSON.parse(JSON.stringify(second))));
});

test("Phone shortcuts are ordered independently of recency and keep previews after unpinning", () => {
  const base = open(initial, terminal, "bottom");
  const a = open(base, file, "center", { pending: true }, ["a"], true);
  const id = ids(a, file),
    term = ids(a, terminal);
  const fixed = toggleMobilePin(toggleMobilePin(a, id), term);
  const read = selectMobile(fixed, term);
  assert.deepEqual(read.mobilePins, [id, term]);
  assert.deepEqual(read.mobile, [term, id]);
  assert.equal(read.focus, base.focus);
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(read))), read);
  const released = toggleMobilePin(read, id);
  const next = open(released, file, "center", { pending: true }, ["b"], true);
  assert.ok(find(next, file, ["a"]));
  assert.deepEqual(next.mobilePins, [term]);
  assert.deepEqual(close(next, [term]).mobilePins, []);
  assert.deepEqual(parseLayout({ ...a, mobilePins: [chat, term, term, id, "gone"] }).mobilePins, [term]);
  assert.equal(toggleMobilePin(a, chat), a);
});

test("addressed panes hidden from Studio menus retain their routes on reload", () => {
  for (const part of ["pi.files.pane", "pi.vcs.changes"]) {
    const pane = side(part);
    const piece = part === "pi.files.pane" ? ["1", "machine", "folder"] : ["2"];
    const layout = open(initial, pane, "right", {}, piece);
    valid(layout);
    assert.deepEqual(find(parseLayout(layout), pane).piece, piece);
  }
});

test("a registry gap neither reopens closed center tabs nor consumes unseen defaults", () => {
  const configured = [info.part, changes.part];
  const first = applyCenter(initial, configured, [info]);
  assert.equal(first.focus, chat);
  assert.deepEqual(first.center, [info.part]);
  const closed = close(first, [ids(first, info)]);
  assert.equal(applyCenter(closed, configured, []), closed);
  const restored = applyCenter(parseLayout(closed), configured, [info, changes]);
  assert.equal(find(restored, info), undefined);
  assert.ok(find(restored, changes));
  assert.equal(restored.focus, chat);
  assert.equal(applyCenter(restored, configured, [info, changes]), restored);
  // Explicit removal and re-addition is different from losing a plugin.
  const removed = applyCenter(restored, [changes.part], [changes]);
  assert.ok(find(applyCenter(removed, configured, [info, changes]), info));
});

test("Terminal toggle preserves placement without folding other views", () => {
  for (const edge of ["right", "bottom"]) {
    const solo = open(initial, terminal, edge);
    const id = ids(solo, terminal);
    const folded = hideTerminal(solo, id);
    assert.ok(hidden(folded, id));
    assert.deepEqual(show(folded, id), solo);
    const shared = open(open(initial, info, edge), terminal, edge);
    const result = hideTerminal(shared, id);
    assert.equal(result.focus, ids(shared, info));
    assert.deepEqual(show(result, id), shared);
    valid(result);
  }
  const dialog = open(initial, terminal, "floating");
  assert.deepEqual(hideTerminal(dialog, ids(dialog, terminal)), dismissDialog(dialog));
});
