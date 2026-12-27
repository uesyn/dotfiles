import type { ThingId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import {
  activatePane,
  applyPaneEdit,
  closePanes,
  groupOf,
  groupsOf,
  keepPane,
  markPending,
  openPending,
  paneTree,
  panesOf,
  parsePaneTree,
  splitPane,
  zoomedGroup,
  zoomPane,
  type PaneEdit,
  type PaneGroup,
  type PaneGroupId,
  type PaneId,
  type PaneNode,
} from "@earendil-works/pi-roam/v1/web/layout";
import type { SideOpenOptions } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Side } from "./lower.tsx";
import type { Edge } from "./placement.ts";
import type { Zone } from "./view-preferences.ts";

export const chat = "transcript" as PaneId;
export type View = { pane: PaneId; piece: readonly string[]; back: PaneId | null; unseen: boolean } & (
  { part: string; thing: null } | { thing: ThingId; part: null }
);
export type Layout = {
  tree: PaneNode;
  views: View[];
  focus: PaneId;
  folded: Edge[];
  lower: PaneGroupId | null;
  center: string[];
};
export const initial: Layout = {
  tree: paneTree([chat]),
  views: [],
  focus: chat,
  folded: [],
  lower: null,
  center: [],
};
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
export function parseLayout(value: unknown): Layout | undefined {
  if (!value || typeof value !== "object") return;
  const { tree: raw, views, focus, folded, lower, center } = value as Layout;
  const tree = parsePaneTree(raw);
  if (
    !tree ||
    !groupOf(tree, chat) ||
    groupOf(tree, chat)?.pending === chat ||
    !Array.isArray(views) ||
    !strings(folded) ||
    folded.some((x) => x !== "right" && x !== "bottom") ||
    !strings(center)
  )
    return;
  const ids = new Set(panesOf(tree));
  if (!ids.has(focus)) return;
  ids.delete(chat);
  for (const v of views) {
    if (
      !v ||
      !ids.delete(v.pane) ||
      !strings(v.piece) ||
      !(
        (typeof v.part === "string" && v.thing === null) ||
        (typeof v.thing === "string" && v.part === null)
      ) ||
      (v.back !== null && typeof v.back !== "string") ||
      typeof v.unseen !== "boolean"
    )
      return;
  }
  if (ids.size) return;
  return tidy({ tree, views, focus, folded, center, lower: typeof lower === "string" ? lower : null });
}
export const layoutSlot = plugin("local.studio").pageSlot<Layout>("layout", {
  initial,
  stored: { version: 1, parse: parseLayout },
});

// The first split separating a group from Chat determines its region. A
// manually created group left of or above Chat belongs to neither button.
export function regions(tree: PaneNode) {
  const result: { right: PaneGroup[]; bottom: PaneGroup[] } = { right: [], bottom: [] };
  function visit(node: PaneNode) {
    if (node.kind === "group") return;
    const index = node.children.findIndex((c) => groupOf(c, chat));
    visit(node.children[index]!);
    result[node.direction === "row" ? "right" : "bottom"].push(
      ...node.children.slice(index + 1).flatMap(groupsOf),
    );
  }
  visit(tree);
  return result;
}
function region(layout: Layout, id: PaneId) {
  const areas = regions(layout.tree);
  return (["right", "bottom"] as const).find((e) => areas[e].some((g) => g.tabs.includes(id)));
}
export function hidden(layout: Layout, id: PaneId) {
  const edge = region(layout, id);
  return edge !== undefined && layout.folded.includes(edge);
}
function tidy(layout: Layout): Layout {
  const areas = regions(layout.tree);
  const folded = layout.folded.filter((e) => areas[e].length);
  const lower = areas.right.find((g) => g.paneGroup === layout.lower)?.paneGroup ?? null;
  // closePanes may pick the first tab of a neighbouring group, even
  // when that group's selected tab is different. A hidden/inactive focus
  // would send keyboard commands to the wrong view (or none at all).
  const active = groupOf(layout.tree, layout.focus)?.active;
  const focus = active && !hidden(layout, active) ? active : (groupOf(layout.tree, chat)!.active ?? chat);
  return { ...layout, folded, lower, focus };
}
export function arrange(layout: Layout, edit: PaneEdit) {
  return tidy({ ...layout, tree: applyPaneEdit(layout.tree, edit) });
}
export function show(layout: Layout, id: PaneId): Layout {
  const group = groupOf(layout.tree, id);
  if (!group) return layout;
  const edge = region(layout, id);
  const zoom = zoomedGroup(layout.tree);
  const tree = activatePane(zoom && zoom !== group ? zoomPane(layout.tree, null) : layout.tree, id);
  return { ...layout, tree, focus: id, folded: layout.folded.filter((e) => e !== edge) };
}
export function close(layout: Layout, ids: readonly PaneId[]): Layout {
  const gone = ids.filter((id) => id !== chat);
  const prev = groupOf(layout.tree, layout.focus);
  const back =
    prev?.pending === layout.focus ? layout.views.find((v) => v.pane === layout.focus)?.back : undefined;
  const next = closePanes(layout.tree, gone, layout.focus);
  const restore =
    gone.includes(layout.focus) && back && prev?.tabs.includes(back) && groupOf(next.tree, back);
  return tidy({
    ...layout,
    tree: restore ? activatePane(next.tree, back) : next.tree,
    views: layout.views.filter((v) => !gone.includes(v.pane)),
    focus: restore ? back : (next.focus ?? chat),
  });
}
export function route(layout: Layout, id: PaneId, piece: readonly string[]): Layout {
  const old = layout.views.find((v) => v.pane === id);
  if (!old || same(old.piece, piece)) return layout;
  return { ...layout, views: layout.views.map((v) => (v === old ? { ...v, piece } : v)) };
}
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);
export function find(layout: Layout, entry: Side, piece?: readonly string[]) {
  return layout.views.find(
    (v) => v.part === entry.part && (entry.tabs === "one" || piece === undefined || same(v.piece, piece)),
  );
}

// A regular add must not replace a pending preview. Insert only in the
// requested group, leaving the other groups' active tabs and sizes alone.
function append(node: PaneNode, group: PaneGroup, id: PaneId): PaneNode {
  if (node.kind === "group") return node === group ? { ...node, tabs: [...node.tabs, id], active: id } : node;
  return { ...node, children: node.children.map((child) => append(child, group, id)) };
}
type Destination = Zone | PaneGroupId;
function place(layout: Layout, id: PaneId, at: Destination, pending: boolean) {
  const { tree, lower } = layout;
  const center = groupOf(tree, chat)!;
  const areas = regions(tree);
  const low = areas.right.find((g) => g.paneGroup === lower);
  const upper = areas.right.find((g) => g !== low);
  const target =
    at === "right"
      ? upper
      : at === "below"
        ? low
        : at === "bottom"
          ? areas.bottom[0]
          : at === "center"
            ? center
            : (groupsOf(tree).find((g) => g.paneGroup === at) ?? center);
  if (target) {
    const before = layout.views.find((v) => v.pane === target.pending)?.back;
    const next = pending
      ? openPending(tree, id, target.paneGroup)
      : { tree: append(tree, target, id), replaced: null };
    return {
      ...next,
      lower,
      back: pending
        ? next.replaced === target.active && before
          ? before
          : (target.active ?? undefined)
        : undefined,
      previous: target.active,
    };
  }
  const anchor = at === "below" ? upper : at === "right" ? low : undefined;
  const edge = anchor ? (at === "below" ? "bottom" : "top") : at === "bottom" ? "bottom" : "right";
  // A newly created right column spans the bottom panel too, regardless of
  // which button was used first. Let splitPane allocate the new group id.
  let next = splitPane(append(tree, center, id), id, (anchor ?? center).paneGroup, edge);
  if (center.active) next = activatePane(next, center.active);
  const added = groupOf(next, id)!;
  if (edge === "right") {
    // Keep adjacent horizontal splits flat, including a left-hand group
    // the person made by hand, just as parsePaneTree will on restore.
    next =
      tree.kind === "split" && tree.direction === "row"
        ? { ...tree, children: [...tree.children, added], sizes: [...tree.sizes.map((x) => x * 0.65), 0.35] }
        : { kind: "split", direction: "row", children: [tree, added], sizes: [0.65, 0.35] };
  } else if (edge === "bottom" && !anchor)
    next = applyPaneEdit(next, {
      kind: "resize",
      direction: "column",
      first: center.paneGroup,
      second: added.paneGroup,
      share: 0.68,
    });
  return {
    previous: null,
    back: null,
    replaced: null,
    tree: pending ? markPending(next, id).tree : next,
    lower: at === "below" ? added.paneGroup : lower,
  };
}
export function open(
  layout: Layout,
  item: Side | ThingId,
  at: Destination,
  options: SideOpenOptions = {},
  piece?: readonly string[],
): Layout {
  const part = typeof item === "string" ? undefined : item;
  const old = part ? find(layout, part, piece ?? []) : layout.views.find((v) => v.thing === item);
  if (old) {
    let next = piece ? route(layout, old.pane, piece) : layout;
    if (options.focus === false) return next;
    if (!options.pending) next = { ...next, tree: keepPane(next.tree, old.pane) };
    return show(next, old.pane);
  }
  const base = part ? "side:" + part.part : "thing:" + item;
  let id = base as PaneId;
  for (let i = 2; groupOf(layout.tree, id); i++) id = `${base}#${i}` as PaneId;
  const background = options.focus === false;
  const { tree, lower, previous, replaced, back } = place(layout, id, at, !!options.pending && !background);
  const view: View = {
    pane: id,
    piece: piece ?? [],
    back: back ?? null,
    unseen: background,
    ...(typeof item === "string" ? { thing: item, part: null } : { part: item.part, thing: null }),
  };
  const next = { ...layout, tree, lower, views: [...layout.views.filter((v) => v.pane !== replaced), view] };
  if (!background) return show(next, id);
  return previous ? { ...next, tree: activatePane(tree, previous) } : next;
}
export function toggle(layout: Layout, edge: Edge, plans: Record<Zone, { targets: Side[] }>): Layout {
  const groups = regions(layout.tree)[edge];
  if (groups.length) {
    const folded = layout.folded.includes(edge)
      ? layout.folded.filter((e) => e !== edge)
      : [...layout.folded, edge];
    return tidy({ ...layout, tree: zoomPane(layout.tree, null), folded });
  }
  let next = layout;
  for (const z of (edge === "right" ? ["right", "below"] : ["bottom"]) as Zone[]) {
    const entries = plans[z].targets.filter((p) => !find(next, p));
    for (const entry of entries) next = open(next, entry, z);
    if (entries.length) next = show(next, find(next, entries[0]!)!.pane);
  }
  return next;
}
