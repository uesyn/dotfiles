import { terminal, zones, resolveLayout, type Zone } from "./view-preferences.ts";
import { usePersonal, useDefaults } from "./preferences.tsx";
import { bool, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { Side } from "./lower.tsx";
const web = plugin("uesyn.studio");
export const edges = ["right", "bottom"] as const;
export type Edge = (typeof edges)[number];
const lowerClosed = web.pageSlot<boolean>("lower-closed", {
  initial: false,
  stored: { version: 1, schema: bool() },
});

export function usePlacement(singles: Side[], session: SessionId) {
  const [closed, setClosed] = usePageSlot(lowerClosed, session);
  return { ...useDestinations(singles), closed, setClosed };
}

export function useDestinations(singles: Side[]) {
  const { layout } = useDefaults();
  const personal = usePersonal().layout ?? {};
  const { left, choices } = resolveLayout(
    layout,
    personal,
    singles.map((p) => p.part),
  );
  const options = singles.filter((p) => p.part !== left);
  function removeElsewhere(part: string, except?: Zone) {
    const next = { ...personal };
    for (const z of zones)
      if (z !== except && personal[z]?.includes(part)) next[z] = choices[z].filter((id) => id !== part);
    return next;
  }
  function chooseLeft(part: string) {
    return { ...removeElsewhere(part), filer: part };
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
    const selected = choices[edge].flatMap((id) => options.filter((p) => p.part === id));
    // Never fill an empty zone with an unrelated tool from the registry.
    const fallback =
      edge === "bottom" && !selected.length && !other.includes(terminal)
        ? options.find((p) => p.part === terminal)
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
  return { left, chooseLeft, options, plans, assign };
}
export type Placement = ReturnType<typeof usePlacement>;
