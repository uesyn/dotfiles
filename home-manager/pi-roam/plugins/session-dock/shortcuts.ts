import type { Config } from "./settings.ts";

// Unlike the + menu, keep shortcuts for views that are already open.
export function selectShortcuts<T extends { part: string; slot: string; opens?: string }>(
  parts: readonly T[],
  items: Config["shortcutItems"],
  defaultIcons: Config["defaultIcons"] = {},
) {
  const menu = parts.filter((part) => part.slot === "side" && part.opens === "menu");
  const icons = new Map(Object.entries(defaultIcons));
  const shortcut = (entry: T, icon?: string | null) => ({
    entry,
    icon: icon ?? icons.get(entry.part) ?? null,
  });
  if (items === null) return menu.map((entry) => shortcut(entry));
  const byId = new Map(menu.map((entry) => [entry.part, entry]));
  return items.flatMap(({ part, icon }) => {
    const entry = byId.get(part);
    byId.delete(part);
    return entry ? [shortcut(entry, icon)] : [];
  });
}
