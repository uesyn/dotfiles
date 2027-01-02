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
import type { SessionPart, SideOpenOptions } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Edge } from "./placement.ts";
import type { Zone } from "./view-preferences.ts";

export type Side = Extract<SessionPart, { slot: "side" }>;
export const chat = "transcript" as PaneId;
export type View = {
  dialog?: true;
  pane: PaneId;
  piece: readonly string[];
  back: PaneId | null;
  unseen: boolean;
} & ({ part: string; thing: null } | { thing: ThingId; part: null });
export type Layout = {
  activeDialog: PaneId | null;
  tree: PaneNode;
  views: View[];
  focus: PaneId;
  folded: Edge[];
  lower: PaneGroupId | null;
  center: string[];
  // Phone selection and recency are independent of active desktop groups.
  mobile?: PaneId[];
  // Shortcuts in pin order, independent of preview status and recency.
  mobilePins?: PaneId[];
};
export const initial: Layout = {
  activeDialog: null,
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
  const { tree: raw, views: stored, focus, folded, lower, center } = value as Layout;
  const tree = parsePaneTree(raw);
  if (
    !tree ||
    !groupOf(tree, chat) ||
    groupOf(tree, chat)?.pending === chat ||
    !Array.isArray(stored) ||
    !strings(folded) ||
    folded.some((x) => x !== "right" && x !== "bottom") ||
    !strings(center)
  )
    return;
  const ids = new Set(panesOf(tree));
  if (!ids.has(focus)) return;
  ids.delete(chat);
  const seen = new Set<PaneId>();
  for (const v of stored) {
    if (
      !v ||
      typeof v.pane !== "string" ||
      !v.pane ||
      v.pane === chat ||
      seen.has(v.pane) ||
      (v.dialog !== undefined && v.dialog !== true) ||
      !strings(v.piece) ||
      !(
        (typeof v.part === "string" && v.thing === null) ||
        (typeof v.thing === "string" && v.part === null)
      ) ||
      (v.back !== null && typeof v.back !== "string") ||
      typeof v.unseen !== "boolean"
    )
      return;
    seen.add(v.pane);
    if (v.dialog ? ids.has(v.pane) : !ids.delete(v.pane)) return;
  }
  if (ids.size) return;
  const { mobile, mobilePins } = value as Layout;
  const restored = tidy({
    ...(strings(mobilePins)
      ? {
          mobilePins: [...new Set(mobilePins)].filter(
            (id) => seen.has(id) && groupOf(tree, id)?.pending !== id,
          ),
        }
      : {}),
    ...(strings(mobile) ? { mobile: [...new Set(mobile)].filter((id) => id === chat || seen.has(id)) } : {}),
    tree,
    activeDialog: null,
    views: stored,
    focus,
    folded,
    center,
    lower: typeof lower === "string" ? lower : null,
  });
  // A stored Explorer tab no longer has a side part to render.
  const stale = stored.filter((v) => v.part === "uesyn.explorer.tree").map((v) => v.pane);
  return stale.length ? close(restored, stale) : restored;
}
export const layoutSlot = plugin("uesyn.studio").pageSlot<Layout>("layout", {
  initial,
  stored: { version: 1, parse: parseLayout },
});

// The first split separating a group from Chat determines its region. A
// manually created group left of or above Chat belongs to neither region.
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
// Follow the path to Chat in normalized coordinates. PaneLayout shares the
// available space between visible children only. Use the innermost boundary
// per edge, even when several nested groups fold together.
export function foldHandles({ tree, folded }: Layout) {
  const handles = new Map<Edge, { edge: Edge; x: number; y: number }>();
  if (zoomedGroup(tree)) return [];
  let x = 0, y = 0, width = 1, height = 1;
  let node = tree;
  while (node.kind === "split") {
    const index = node.children.findIndex((child) => groupOf(child, chat));
    const row = node.direction === "row";
    const edge = row ? "right" : "bottom";
    const collapsed = folded.includes(edge);
    const { sizes } = node;
    const sum = (end: number) => sizes.slice(0, end).reduce((a, b) => a + b, 0);
    const total = sum(collapsed ? index + 1 : node.sizes.length);
    const start = sum(index) / total;
    const share = node.sizes[index]! / total;
    if (index + 1 < node.children.length) {
      handles.set(edge, {
        edge,
        x: row ? (collapsed ? 1 : x + width * (start + share)) : x + width / 2,
        y: row ? y + height / 2 : (collapsed ? 1 : y + height * (start + share)),
      });
    }
    if (row) {
      x += width * start;
      width *= share;
    } else {
      y += height * start;
      height *= share;
    }
    node = node.children[index]!;
  }
  return [...handles.values()];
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
export function dismissDialog(layout: Layout): Layout {
  return layout.activeDialog === null ? layout : { ...layout, activeDialog: null };
}
export function selectMobile(layout: Layout, id: PaneId): Layout {
  return { ...layout, mobile: [id, ...(layout.mobile ?? []).filter((n) => n !== id)] };
}

export function pin(layout: Layout, id: PaneId): Layout {
  return { ...layout, tree: keepPane(layout.tree, id) };
}

// Keeping a preview is permanent. Removing a shortcut must never put the
// tab back at risk of replacement, or close it in the desktop layout.
export function toggleMobilePin(layout: Layout, id: PaneId): Layout {
  if (!layout.views.some((v) => v.pane === id)) return layout;
  const pins = layout.mobilePins ?? [];
  if (pins.includes(id)) return { ...layout, mobilePins: pins.filter((p) => p !== id) };
  return { ...pin(layout, id), mobilePins: [...pins, id] };
}

export function show(layout: Layout, id: PaneId): Layout {
  if (layout.views.some((v) => v.dialog && v.pane === id)) return { ...layout, activeDialog: id };
  const group = groupOf(layout.tree, id);
  if (!group) return layout;
  const edge = region(layout, id);
  const zoom = zoomedGroup(layout.tree);
  const tree = activatePane(zoom && zoom !== group ? zoomPane(layout.tree, null) : layout.tree, id);
  return {
    ...dismissDialog(layout),
    tree,
    focus: id,
    folded: layout.folded.filter((e) => e !== edge),
  };
}
function closeInTree(
  { tree, focus }: Pick<Layout, "tree" | "focus">,
  views: View[],
  gone: readonly PaneId[],
) {
  const prev = groupOf(tree, focus);
  const back = prev?.pending === focus ? views.find((v) => v.pane === focus)?.back : undefined;
  const next = closePanes(tree, gone, focus);
  if (gone.includes(focus) && back && prev?.tabs.includes(back) && groupOf(next.tree, back))
    return { tree: activatePane(next.tree, back), focus: back };
  return next;
}
export function close(layout: Layout, ids: readonly PaneId[]): Layout {
  const gone = ids.filter((id) => id !== chat);
  const next = closeInTree(layout, layout.views, gone);
  return tidy({
    ...layout,
    activeDialog: layout.activeDialog && gone.includes(layout.activeDialog) ? null : layout.activeDialog,
    tree: next.tree,
    views: layout.views.filter((v) => !gone.includes(v.pane)),
    ...(layout.mobilePins ? { mobilePins: layout.mobilePins.filter((id) => !gone.includes(id)) } : {}),
    ...(layout.mobile ? { mobile: layout.mobile.filter((id) => !gone.includes(id)) } : {}),
    focus: next.focus ?? chat,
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
// A replacement preview inherits the first preview's return tab. With no
// active preview, closing should return to whatever was active when opened.
function insert(tree: PaneNode, target: PaneGroup, views: View[], id: PaneId, pending: boolean) {
  const next = pending
    ? openPending(tree, id, target.paneGroup)
    : { tree: append(tree, target, id), replaced: null };
  const back =
    next.replaced && next.replaced === target.active
      ? (views.find((v) => v.pane === next.replaced)?.back ?? null)
      : pending
        ? target.active
        : null;
  return { ...next, back, previous: target.active };
}
function first(tree: PaneNode, id: PaneId, pending: boolean) {
  return { previous: null, back: null, replaced: null, tree: pending ? markPending(tree, id).tree : tree };
}
function place(layout: Layout, id: PaneId, at: Exclude<Zone, "floating"> | PaneGroupId, pending: boolean) {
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
  if (target) return { ...insert(tree, target, layout.views, id, pending), lower };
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
    ...first(next, id, pending),
    lower: at === "below" ? added.paneGroup : lower,
  };
}
export function open(
  layout: Layout,
  item: Side | ThingId,
  at: Zone | PaneGroupId,
  options: SideOpenOptions = {},
  piece?: readonly string[],
  phone = false,
): Layout {
  const part = typeof item === "string" ? undefined : item;
  const old = part ? find(layout, part, piece ?? []) : layout.views.find((v) => v.thing === item);
  const background = options.focus === false;
  // A dismissed dialog is not an open tab. A group's + or changed default
  // can place it in the grid without losing its identity or retained content.
  const dock = old?.dialog && !phone && at !== "floating" && layout.activeDialog !== old.pane;
  if (old && !dock) {
    let next = piece ? route(layout, old.pane, piece) : layout;
    if (background) return next;
    if (!options.pending) next = pin(next, old.pane);
    return phone ? selectMobile(next, old.pane) : show(next, old.pane);
  }
  const base = part ? "side:" + part.part : "thing:" + item;
  let id = old?.pane ?? (base as PaneId);
  if (!old) {
    for (let i = 2; layout.views.some((v) => v.pane === id); i++) id = `${base}#${i}` as PaneId;
  }
  const view: View = {
    pane: id,
    piece: piece ?? old?.piece ?? [],
    back: null,
    unseen: old?.unseen ?? background,
    ...(typeof item === "string" ? { thing: item, part: null } : { part: item.part, thing: null }),
  };
  if (at === "floating") {
    const next: Layout = { ...layout, views: [...layout.views, { ...view, dialog: true }] };
    return background ? next : phone ? selectMobile(next, id) : show(next, id);
  }
  const placed = place(layout, id, at, !!options.pending && !background);
  const views = [
    ...layout.views.filter((v) => v !== old && v.pane !== placed.replaced),
    { ...view, back: placed.back },
  ];
  // Inserting into a desktop group need not select it on desktop. The one
  // exception is replacing that group's selected preview: its old id is gone.
  const tree =
    (background || phone) && placed.previous && placed.previous !== placed.replaced
      ? activatePane(placed.tree, placed.previous)
      : placed.tree;
  const next: Layout = { ...layout, tree, lower: placed.lower, views };
  if (placed.replaced) {
    if (layout.focus === placed.replaced) next.focus = id;
    if (next.mobilePins) next.mobilePins = next.mobilePins.filter((n) => n !== placed.replaced);
    if (next.mobile) next.mobile = next.mobile.filter((n) => n !== placed.replaced);
  }
  return background ? next : phone ? selectMobile(next, id) : show(next, id);
}
// Keep the once-per-session marker across registry gaps. A new default
// only becomes applied when its view is available for the first time.
export function applyCenter(layout: Layout, configured: string[], targets: Side[]): Layout {
  const center = configured.filter((id) => layout.center.includes(id) || targets.some((p) => p.part === id));
  if (same(center, layout.center)) return layout;
  let next = layout;
  for (const p of targets)
    if (!layout.center.includes(p.part)) next = open(next, p, "center", { focus: false });
  return { ...next, center };
}

// The Terminal shortcut hides a view, not its processes or neighbouring views.
export function hideTerminal(layout: Layout, id: PaneId): Layout {
  if (layout.activeDialog === id) return dismissDialog(layout);
  const group = groupOf(layout.tree, id);
  if (group?.active !== id || hidden(layout, id)) return layout;
  const sibling = group.tabs.find((tab) => tab !== id);
  if (sibling) return show(layout, sibling);
  const edge = region(layout, id);
  if (edge && regions(layout.tree)[edge].length === 1) return toggle(layout, edge);
  // A split cannot be folded independently. Remove just its tab.
  return close(layout, [id]);
}

export function toggle(layout: Layout, edge: Edge): Layout {
  if (!regions(layout.tree)[edge].length) return layout;
  const folded = layout.folded.includes(edge)
    ? layout.folded.filter((e) => e !== edge)
    : [...layout.folded, edge];
  return tidy({ ...layout, tree: zoomPane(layout.tree, null), folded });
}
