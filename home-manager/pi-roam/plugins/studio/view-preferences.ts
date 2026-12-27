import type { Preferences } from "./defaults.ts";
export const zones = ["center", "right", "below", "bottom", "floating"] as const;
export type Zone = (typeof zones)[number];
export const files = "pi.files.pane";
type PersonalLayout = Record<Zone, string[] | null> & { filer: string | null };

// Resolve singleton ownership by source first and by zone only within a source.
// A personal empty list suppresses that zone's defaults, not other zones.
export function resolveLayout(layout: Preferences["layout"], personal: PersonalLayout) {
  const choices: Record<Zone, string[]> = { center: [], right: [], below: [], bottom: [], floating: [] };
  const used = new Set<string>();
  function claim(id: string) {
    if (!id || used.has(id)) return false;
    used.add(id);
    return true;
  }
  let left = "";
  if (personal.filer && claim(personal.filer)) left = personal.filer;
  for (const zone of zones) choices[zone] = personal[zone]?.filter(claim) ?? [];
  if (personal.filer === null && layout?.filer && claim(layout.filer)) left = layout.filer;
  for (const zone of zones) {
    if (personal[zone] === null) choices[zone] = layout?.[zone]?.filter(claim) ?? [];
  }
  if (personal.filer === null && layout?.filer === undefined && !used.has(files)) left = files;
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
