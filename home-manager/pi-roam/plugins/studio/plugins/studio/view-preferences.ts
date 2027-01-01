import type { Preferences } from "./defaults.ts";
export const zones = ["center", "right", "below", "bottom", "floating"] as const;
export type Zone = (typeof zones)[number];
export const files = "pi.files.pane";
export const explorer = "uesyn.explorer.tree";
export const vcs = "pi.vcs.changes";
// Hide redundant launchers, not the panes: other plugins can still address them.
export function stockNavigation(part: string) {
  // The standalone review launcher is already in Studio's toolbar.
  return part === files || part === vcs || part === "uesyn.changes.review";
}
export const terminal = "pi.terminals.pane";
export const btw = "uesyn.btw.pane";

// Explorer can reveal the current conversation root, but cannot consume a
// Files route to another directory, machine or conversation.
export function revealExplorer(
  value: unknown,
  conversation: string,
  root: { machine: string; folder: string } | null,
) {
  if (value === undefined) return true;
  if (!value || typeof value !== "object") return false;
  // Files folder mentions supply only a spot; the omitted conversation is the view's own.
  if ("conversation" in value && value.conversation !== undefined && value.conversation !== conversation) return false;
  if (!("spot" in value) || value.spot === undefined) return true;
  const spot = value.spot;
  if (!root || !spot || typeof spot !== "object" || !("machine" in spot) || !("path" in spot)) return false;
  return spot.machine === root.machine && spot.path === root.folder;
}

type PersonalLayout = Partial<Record<Zone, string[] | null> & { filer: string | null }>;

// Resolve singleton ownership by source first and by zone only within a source.
// A personal empty list suppresses that zone's defaults, not other zones.
export function resolveLayout(
  layout: Preferences["layout"],
  personal: PersonalLayout,
  mounted: readonly string[],
) {
  const choices: Record<Zone, string[]> = { center: [], right: [], below: [], bottom: [], floating: [] };
  const used = new Set<string>();
  function claim(id: string) {
    if (!id || stockNavigation(id) || used.has(id)) return false;
    used.add(id);
    return true;
  }
  let left = "";
  if (personal.filer === explorer && claim(explorer)) left = explorer;
  for (const zone of zones) choices[zone] = personal[zone]?.filter(claim) ?? [];
  if (personal.filer == null && layout?.filer === explorer && claim(explorer)) left = explorer;
  for (const zone of zones) {
    if (personal[zone] == null) choices[zone] = layout?.[zone]?.filter(claim) ?? [];
  }
  // Suggestions are resolved against live menu contributions, never written to storage.
  // Claim every explicit assignment first, including those of temporarily missing views.
  const free = (id: string) => mounted.includes(id) && !used.has(id);
  if (personal.filer == null && layout?.filer === undefined && free(explorer)) left = explorer;
  if (personal.floating == null && layout?.floating === undefined && free(btw)) choices.floating.push(btw);
  return { left, choices };
}

// Swap only mounted tools; absent plugins keep their original positions.
export function moveTool(sequence: readonly string[], mounted: string[], i: number, step: number) {
  const ranked = [...new Set([...sequence, ...mounted])];
  const from = ranked.indexOf(mounted[i]!);
  const to = ranked.indexOf(mounted[i + step]!);
  if (from >= 0 && to >= 0) [ranked[from], ranked[to]] = [ranked[to]!, ranked[from]!];
  return ranked;
}
