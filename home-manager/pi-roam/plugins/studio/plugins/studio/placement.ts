import { terminal, zones, resolveLayout, type Zone } from "./view-preferences.ts";
import { usePersonal, useDefaults } from "./preferences.tsx";
import type { Side } from "./panels.ts";
export const edges = ["right", "bottom"] as const;
export type Edge = (typeof edges)[number];
export function useDestinations(singles: Side[]) {
  const { layout } = useDefaults();
  const personal = usePersonal().layout ?? {};
  const choices = resolveLayout(
    layout,
    personal,
    singles.map((p) => p.part),
  );
  function removeElsewhere(part: string, except?: Zone) {
    const next = { ...personal };
    for (const z of zones)
      if (z !== except && personal[z]?.includes(part)) next[z] = choices[z].filter((id) => id !== part);
    return next;
  }
  function assign(zone: Zone, part: string, checked: boolean) {
    // Keep assignments from temporarily unavailable plugins. Only copy an
    // automatic suggestion when the user explicitly adds a second tab.
    const current =
      plans[zone].automatic && checked
        ? [...choices[zone], ...plans[zone].targets.map((p) => p.part)]
        : choices[zone];
    return {
      ...(checked ? removeElsewhere(part, zone) : personal),
      [zone]: checked ? [...current, part] : current.filter((id) => id !== part),
    };
  }
  function plan(edge: Zone) {
    const other = zones.filter((z) => z !== edge).flatMap((z) => choices[z]);
    const selected = choices[edge].flatMap((id) => singles.filter((p) => p.part === id));
    // Never fill an empty zone with an unrelated tool from the registry.
    const fallback =
      edge === "bottom" && !selected.length && !other.includes(terminal)
        ? singles.find((p) => p.part === terminal)
        : undefined;
    return { configured: choices[edge], targets: fallback ? [fallback] : selected, automatic: !!fallback };
  }
  const plans = {
    right: plan("right"),
    floating: plan("floating"),
    bottom: plan("bottom"),
    center: plan("center"),
    below: plan("below"),
  };
  return { plans, assign };
}
