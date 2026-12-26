import { str, bool, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { Side } from "./lower.tsx";
const web = plugin("local.studio");
export const edges = ["right", "bottom"] as const;
export type Edge = (typeof edges)[number];
export const zones = ["center", "right", "below", "bottom"] as const;
export type Zone = (typeof zones)[number];
export const files = "pi.files.pane";
const terminal = "pi.terminals.pane";
const leftView = web.pageSlot<string>("lower-view", {
  initial: files,
  stored: { version: 1, schema: str() },
});
// Read existing single-view preferences as one-item selections. Empty means auto.
function panelViews(name: string) {
  return web.pageSlot<string[]>(name, {
    initial: [],
    stored: {
      version: 1,
      parse(value) {
        if (typeof value === "string") return value ? [value] : [];
        return Array.isArray(value) && value.every((v) => typeof v === "string")
          ? [...new Set<string>(value)]
          : undefined;
      },
    },
  });
}
const rightView = panelViews("right-view");
const centerView = panelViews("center-view");
const rightLower = panelViews("right-lower");
const bottomView = panelViews("bottom-view");
const lowerClosed = web.pageSlot<boolean>("lower-closed", {
  initial: false,
  stored: { version: 1, schema: bool() },
});

export function usePlacement(singles: Side[], session: SessionId) {
  const [left, setLeft] = usePageSlot(leftView);
  const [right, setRight] = usePageSlot(rightView);
  const [bottom, setBottom] = usePageSlot(bottomView);
  const [center, setCenter] = usePageSlot(centerView);
  const [below, setBelow] = usePageSlot(rightLower);
  const [closed, setClosed] = usePageSlot(lowerClosed, session);
  const options = singles.filter((p) => p.part !== left);
  function chooseLeft(part: string) {
    setLeft(part);
    setClosed(false);
    if (part) removeElsewhere(part);
  }
  const choices = { right, bottom, center, below };
  const setters = { right: setRight, bottom: setBottom, center: setCenter, below: setBelow };
  function removeElsewhere(part: string, except?: Zone) {
    for (const z of zones)
      if (z !== except && choices[z].includes(part)) setters[z]((old) => old.filter((id) => id !== part));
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
      candidates.find((p) => p.part === "pi.vcs.changes") ??
      candidates[0];
    const targets = selected.length ? selected : automatic ? [automatic] : [];
    return { targets, automatic: !selected.length && !!automatic };
  }
  const plans = {
    right: plan("right"),
    bottom: plan("bottom"),
    center: plan("center"),
    below: plan("below"),
  };
  return { left, chooseLeft, closed, setClosed, options, plans, assign };
}
export type Placement = ReturnType<typeof usePlacement>;
