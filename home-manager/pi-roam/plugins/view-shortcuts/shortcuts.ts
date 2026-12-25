import { builtInIcons, type IconMap } from "./icons.ts";

export type Settings = {
  defaultIcons: IconMap;
  showOnMobile: boolean;
  showIcons: boolean;
  showLabels: boolean;
  items: readonly { part: string; icon?: string | null }[] | null;
};

// Unlike the + menu, keep shortcuts for views that are already open.
export function selectShortcuts<T extends { part: string; slot: string; opens?: string }>(
  parts: readonly T[],
  items: Settings["items"],
  defaultIcons: IconMap = {},
) {
  const menu = parts.filter((part) => part.slot === "side" && part.opens === "menu");
  const icons = new Map(Object.entries({ ...builtInIcons, ...defaultIcons }));
  const shortcut = (entry: T, icon?: string | null) => ({
    entry,
    icon: icon ?? icons.get(entry.part) ?? null,
  });
  if (items === null) return menu.map((entry) => shortcut(entry));
  const byId = new Map(menu.map((entry) => [entry.part, entry]));
  return items.flatMap(({ part, icon }) => {
    const entry = byId.get(part);
    return entry ? [shortcut(entry, icon)] : [];
  });
}
