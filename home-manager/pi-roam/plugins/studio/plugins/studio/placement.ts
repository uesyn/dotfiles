import { files, terminal, vcs, zones, resolveLayout, type Zone } from "./view-preferences.ts";
import { slots, useDefaults } from "./preferences.tsx";
import { bool, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { Side } from "./lower.tsx";
const web = plugin("local.studio");
export const edges = ["right", "bottom"] as const;
export type Edge = (typeof edges)[number];
const lowerClosed = web.pageSlot<boolean>("lower-closed", {
  initial: false,
  stored: { version: 1, schema: bool() },
});

export function usePlacement(singles: Side[], session: SessionId) {
  const { layout } = useDefaults();
  const [filer, setLeft] = usePageSlot(slots.filer);
  const [personalRight, setRight] = usePageSlot(slots.right);
  const [personalBottom, setBottom] = usePageSlot(slots.bottom);
  const [personalCenter, setCenter] = usePageSlot(slots.center);
  const [personalBelow, setBelow] = usePageSlot(slots.below);
  const [floating, setFloating] = usePageSlot(slots.floating);
  const personal = {
    floating,
    filer,
    right: personalRight,
    bottom: personalBottom,
    center: personalCenter,
    below: personalBelow,
  };
  const { left, choices } = resolveLayout(
    layout,
    personal,
    singles.map((p) => p.part),
  );
  const { right, below } = choices;
  const [closed, setClosed] = usePageSlot(lowerClosed, session);
  const options = singles.filter((p) => p.part !== left);
  function chooseLeft(part: string) {
    setLeft(part);
    setClosed(false);
    if (part) removeElsewhere(part);
  }
  const setters = {
    floating: setFloating,
    right: setRight,
    bottom: setBottom,
    center: setCenter,
    below: setBelow,
  };
  function removeElsewhere(part: string, except?: Zone) {
    for (const z of zones)
      if (z !== except && personal[z]?.includes(part)) setters[z](choices[z].filter((id) => id !== part));
  }
  function assign(zone: Zone, part: string, checked: boolean) {
    if (checked) {
      removeElsewhere(part, zone);
      // Make the suggested top tab removable once the column is split.
      if (zone === "below" && plans.right.automatic)
        setRight([...right, ...plans.right.targets.map((p) => p.part)].filter((id) => id !== part));
    }
    // Keep assignments from temporarily unavailable plugins. Only copy an
    // automatic suggestion when the user explicitly adds a second tab.
    const current =
      plans[zone].automatic && checked
        ? [...choices[zone], ...plans[zone].targets.map((p) => p.part)]
        : choices[zone];
    setters[zone](checked ? [...current, part] : current.filter((id) => id !== part));
  }
  function plan(edge: Zone) {
    const other = zones.filter((z) => z !== edge).flatMap((z) => choices[z]);
    const selected = choices[edge].flatMap((id) => options.filter((p) => p.part === id));
    if (
      edge === "center" ||
      edge === "floating" ||
      edge === "below" ||
      (edge === "right" && !selected.length && below.some((id) => options.some((p) => p.part === id)))
    )
      return {
        targets: selected,
        automatic: false,
      };
    const placement = edge === "right" ? "beside" : "below";
    const candidates = options.filter((p) => p.placement === placement && !other.includes(p.part));
    const automatic =
      candidates.find((p) => p.part === (edge === "right" ? files : terminal)) ??
      candidates.find((p) => p.part === vcs) ??
      candidates[0];
    const targets = selected.length ? selected : automatic ? [automatic] : [];
    return { targets, automatic: !selected.length && !!automatic };
  }
  const plans = {
    right: plan("right"),
    floating: plan("floating"),
    bottom: plan("bottom"),
    center: plan("center"),
    below: plan("below"),
  };
  return { left, chooseLeft, closed, setClosed, options, plans, assign };
}
export type Placement = ReturnType<typeof usePlacement>;
