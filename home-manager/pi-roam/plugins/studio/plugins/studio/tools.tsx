import type { SessionPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { IconButton } from "@earendil-works/elanor-react";
import { usePersonal, useDefaults, useIcons } from "./preferences.tsx";
import {
  createPortal,
  useMessageText,
  useMessages,
  ExpandMoreIcon,
  ExpandLessIcon,
  ChoiceRow,
  RowList,
} from "@earendil-works/pi-roam/v1/web";
import { groupOf, zoomedGroup } from "@earendil-works/pi-roam/v1/web/layout";

import { useState, type ReactNode } from "react";
import { find, regions, hidden as folded, toggle, close, type Layout } from "./panels.ts";
import { messages } from "./plugin.ts";

import type { Side } from "./lower.tsx";
import type { Placement, Edge } from "./placement.ts";
import { explorer, changes, terminal, stockNavigation } from "./view-preferences.ts";

import styles from "./tools.module.css";

export type Targets = {
  lower: HTMLDivElement | null;
  sidebarVisible: boolean;
  revealSidebar: () => void;
  rail: HTMLDivElement | null;
  panels: HTMLDivElement | null;
};
export function PanelIcon({ edge }: { edge: "left" | "right" | "bottom" | "above" | "below" | "floating" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <rect x="2" y="3" width="16" height="14" rx="2" />
      {(edge === "above" || edge === "below") && (
        <rect x="12" y={edge === "above" ? 3 : 10} width="6" height="7" fill="currentColor" />
      )}
      <path
        d={
          edge === "floating"
            ? "M6 6h8v8H6z"
            : edge === "above" || edge === "below"
              ? "M12 3v14 M12 10h6"
              : edge === "left"
                ? "M7 3v14"
                : edge === "right"
                  ? "M13 3v14"
                  : "M2 12h16"
        }
      />
    </svg>
  );
}
export function useTools(parts: readonly SessionPart[]) {
  const { decorate } = useIcons();
  const entries = parts.filter((p): p is Side => p.slot === "side" && !stockNavigation(p.part)).map(decorate);
  const menu = entries.filter((p) => p.opens === "menu");
  return { entries, menu, singles: menu.filter((p) => p.tabs === "one") };
}
export function useShortcuts(menu: Side[]) {
  const { activityBar } = useDefaults();
  const entries = [...menu];
  const { hidden, order } = usePersonal().activityBar ?? {};
  const omit = hidden ?? activityBar?.hidden ?? [];
  const sequence = order ?? activityBar?.order ?? [explorer, changes, terminal];
  const rank = (part: string) => (sequence.includes(part) ? sequence.indexOf(part) : sequence.length);
  entries.sort((a, b) => rank(a.part) - rank(b.part));
  const visible = entries.filter((e) => !omit.includes(e.part));
  return { entries, visible, omit, sequence };
}

// A native details summary isn't a reliable tap target inside a swipeable phone drawer.
export function Disclosure({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <RowList>
        <ChoiceRow
          Icon={open ? ExpandLessIcon : ExpandMoreIcon}
          name={label}
          data={{ "data-studio-disclosure": name }}
          onChoose={() => setOpen(!open)}
        />
      </RowList>
      {open && children}
    </>
  );
}

export function Actions({
  rail,
  panels,
  shortcuts,
  layout,
  edit,
  placement,
  embedded,
  sidebarVisible,
  openTool,
}: Targets & {
  shortcuts: ReturnType<typeof useShortcuts>;
  layout: Layout;
  edit: (f: (l: Layout) => Layout) => void;
  placement: Placement;
  embedded: Side | undefined;
  openTool: (p: Side) => void;
}) {
  const text = useMessageText();
  const { t } = useMessages(messages);
  const { visible } = shortcuts;
  const { closed, setClosed } = placement;
  const areas = regions(layout.tree);
  if (!rail) return null;
  function panel(edge: Edge | "floating") {
    const available = edge === "floating" ? !!layout.floating : areas[edge].length > 0;
    const name = t(edge);
    return (
      <IconButton
        data-studio-edge={edge}
        aria-label={name}
        title={available ? name : t("emptyPanel")}
        aria-pressed={
          edge === "floating" ? !!layout.floating?.visible : available && !layout.folded.includes(edge)
        }
        disabled={!available}
        onClick={() => edit((l) => toggle(l, edge))}
      >
        <PanelIcon edge={edge} />
      </IconButton>
    );
  }
  function tool(p: (typeof visible)[number]) {
    const name = text(p.title);
    const current = p.tabs === "one" ? find(layout, p) : undefined;
    const group = current && groupOf(layout.tree, current.pane);
    const zoom = zoomedGroup(layout.tree);
    const active =
      embedded === p
        ? sidebarVisible && !closed
        : !!current &&
          group?.active === current.pane &&
          !folded(layout, current.pane) &&
          (!zoom || zoom === group);
    const Icon = p.icon;
    return (
      <IconButton
        key={p.part}
        data-studio-tool={p.part}
        aria-label={name}
        aria-pressed={p.tabs === "one" ? !!current || (embedded === p && active) : undefined}
        data-focused={active || undefined}
        title={current && active ? `${t("close")}: ${name}` : name}
        onClick={(event) => {
          if (embedded === p && active) setClosed(true);
          else if (current && active) edit((l) => close(l, [current.pane]));
          else {
            if (embedded !== p) event.currentTarget.blur();
            openTool(p);
          }
        }}
      >
        <Icon />
      </IconButton>
    );
  }
  return (
    <>
      {createPortal(<div className={styles.tools}>{visible.map((p) => tool(p))}</div>, rail)}
      {panels &&
        createPortal(
          <>
            {panel("floating")}
            {panel("bottom")}
            {panel("right")}
          </>,
          panels,
        )}
    </>
  );
}
