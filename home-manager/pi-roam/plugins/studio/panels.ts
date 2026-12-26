import { bool, obj, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useLayoutEffect, useState } from "react";
import styles from "./layout.module.css";

type Edge = "right" | "bottom";
const folds = plugin("local.studio").pageSlot<Record<Edge, boolean>>("folds", {
  initial: { right: false, bottom: false },
  stored: { version: 1, schema: obj({ right: bool(), bottom: bool() }) },
});
type Split = { edge: Edge; main: Element; rest: Element[]; panes: PaneId[] };

// SessionTabs exposes the area's ref and pane IDs but not its split tree.
// The only layout adapter: follow the transcript's PaneTabModel.mark up to
// the area boundary. Accept only alternating ARIA dividers and tab-bearing
// cells. Never guess from tab titles, placement hints or saved Coding state.
function splits(tabs: SessionTabs): Split[] {
  const area = tabs.area.current;
  if (!area) return [];
  const known = new Map<string, PaneId>(tabs.views.map(({ pane }) => [pane, pane]));
  const marks = new Map<PaneId, Element>();
  for (const mark of area.querySelectorAll("[data-pane-tab]")) {
    const pane = known.get(mark.getAttribute("data-pane-tab") ?? "");
    if (!pane) continue;
    // A nested layout with overlapping IDs is ambiguous. Don't hide it.
    if (marks.has(pane)) return [];
    marks.set(pane, mark);
  }
  const chat = tabs.views.find((v) => v.kind === "transcript");
  const result: Split[] = [];
  for (
    let main = chat && marks.get(chat.pane);
    main && main !== area;
    main = main.parentElement ?? undefined
  ) {
    const divider = main.nextElementSibling;
    const orientation = divider?.getAttribute("aria-orientation");
    if (orientation !== "vertical" && orientation !== "horizontal") continue;
    const rest: Element[] = [];
    const panes: PaneId[] = [];
    let next = divider;
    while (next?.matches(`[role="separator"][aria-orientation="${orientation}"]`)) {
      const cell = next.nextElementSibling;
      if (!cell) break;
      const inside = Array.from(marks, ([pane, mark]) => (cell.contains(mark) ? pane : undefined)).filter(
        (p) => p !== undefined,
      );
      if (!inside.length) break;
      panes.push(...inside);
      rest.push(next, cell);
      next = cell.nextElementSibling;
    }
    if (rest.length && !next)
      result.push({ edge: orientation === "vertical" ? "right" : "bottom", main, rest, panes });
  }
  return result;
}

// side.open reuses a non-Chat group, even a folded one. Only Chat's own
// add menu asks Coding to split beside Chat. Follow its trigger to the
// portalled popup, never a document-wide item or another session's menu.
function addBesideChat(tabs: SessionTabs, part: string) {
  const area = tabs.area.current;
  const chat = tabs.views.find((v) => v.kind === "transcript");
  if (!area || !chat) return;
  const mark = area.querySelector(`[data-pane-tab="${CSS.escape(chat.pane)}"]`);
  const trigger = mark?.closest("[data-pane-tabs]")?.querySelector<HTMLButtonElement>("[data-coding-add]");
  if (!trigger || !trigger.checkVisibility()) return;
  if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
  requestAnimationFrame(() => {
    if (!area.isConnected || tabs.area.current !== area || !area.contains(trigger)) return;
    const id = trigger.getAttribute("aria-controls");
    const menu = id ? area.ownerDocument.getElementById(id) : null;
    if (!menu?.matches("[data-coding-add-menu]") || trigger.getAttribute("aria-expanded") !== "true") return;
    const item = menu.querySelector<HTMLElement>(`[data-coding-add-item="${CSS.escape(part)}"]`);
    if (item) item.click();
    else trigger.click();
  });
}

// Hide the split cells, not their React content. Their tabs, pending previews,
// scrollback and native divider shares stay owned by the original frame.
export function usePanels(session: SessionId, tabs: SessionTabs | undefined) {
  const phone = useNarrowViewport();
  const [layout, setLayout] = useState<Split[]>([]);
  const [folded, fold] = usePageSlot(folds, session);
  useLayoutEffect(() => {
    const next = tabs && !phone ? splits(tabs) : [];
    setLayout(next);
    // A missing composer or a phone layout says nothing about desktop folds.
    if (!tabs || phone) return;
    // Native zoom removes every divider without removing the other views.
    // Keep saved folds until the split tree is visible again.
    if (!next.length && tabs.views.some((v) => v.kind !== "transcript")) return;
    // Explicit navigation into a folded group takes priority over restoration.
    fold((old) => {
      const keep = (edge: Edge) =>
        old[edge] &&
        next.some((s) => s.edge === edge) &&
        !next.some((s) => s.edge === edge && s.panes.includes(tabs.shown));
      const right = keep("right"),
        bottom = keep("bottom");
      return right === old.right && bottom === old.bottom ? old : { right, bottom };
    });
  }, [tabs, phone, fold]);
  useLayoutEffect(() => {
    const hidden = layout.filter((s) => folded[s.edge]);
    for (const split of hidden) {
      split.main.classList.add(styles.stretched);
      for (const el of split.rest) el.classList.add(styles.folded);
    }
    return () => {
      for (const split of hidden) {
        split.main.classList.remove(styles.stretched);
        for (const el of split.rest) el.classList.remove(styles.folded);
      }
    };
  }, [layout, folded]);
  return {
    has: (edge: Edge) => layout.some((s) => s.edge === edge),
    visible: (edge: Edge) => layout.some((s) => s.edge === edge) && !folded[edge],
    toggle(edge: Edge, part: string, open: () => void) {
      const groups = layout.filter((s) => s.edge === edge);
      if (!tabs || !groups.length) {
        if (tabs && edge === "right" && tabs.views.some((v) => v.kind !== "transcript"))
          addBesideChat(tabs, part);
        else open();
        return;
      }
      if (folded[edge]) {
        fold((old) => ({ ...old, [edge]: false }));
        return;
      }
      const chat = tabs.views.find((v) => v.kind === "transcript");
      if (chat && groups.some((s) => s.panes.includes(tabs.shown))) tabs.show(chat.pane);
      fold((old) => ({ ...old, [edge]: true }));
    },
  };
}
