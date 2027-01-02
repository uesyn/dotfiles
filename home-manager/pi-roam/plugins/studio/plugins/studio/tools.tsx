import type { SessionPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Button, IconButton } from "@earendil-works/elanor-react";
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
import { find, hidden as folded, close, hideTerminal, type Layout } from "./panels.ts";
import { messages } from "./messages.ts";

import type { Side } from "./lower.tsx";
import type { Placement } from "./placement.ts";
import { explorer, terminal, btw, stockNavigation } from "./view-preferences.ts";

import styles from "./tools.module.css";

export type Targets = {
  lower: HTMLDivElement | null;
  sidebarVisible: boolean;
  revealSidebar: () => void;
  rail: HTMLDivElement | null;
  terminalSlot: HTMLDivElement | null;
};
export function useTools(parts: readonly SessionPart[]) {
  const { decorate } = useIcons();
  const entries = parts.filter((p): p is Side => p.slot === "side").map(decorate);
  const menu = entries.filter((p) => p.opens === "menu" && !stockNavigation(p.part));
  return { entries, menu, singles: menu.filter((p) => p.tabs === "one") };
}
export function useShortcuts(menu: Side[], phone = false) {
  const { activityBar } = useDefaults();
  const entries = menu.filter((p) => p.part !== btw && (phone || p.part !== terminal));
  const { hidden, order } = usePersonal().activityBar ?? {};
  const omit = hidden ?? activityBar?.hidden ?? [];
  const sequence = order ?? activityBar?.order ?? [explorer, terminal];
  const rank = (part: string) => (sequence.includes(part) ? sequence.indexOf(part) : sequence.length);
  entries.sort((a, b) => rank(a.part) - rank(b.part));
  const visible = entries.filter((e) => !omit.includes(e.part));
  return { entries, visible, omit, sequence, terminalTool: menu.find((p) => p.part === terminal) };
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
  terminalSlot,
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
  const { visible, terminalTool } = shortcuts;
  const { closed, setClosed } = placement;
  function tool(p: (typeof visible)[number]) {
    const dedicated = p === terminalTool;
    const name = dedicated ? t("terminal") : text(p.title);
    const current = p.tabs === "one" ? find(layout, p) : undefined;
    const group = current && groupOf(layout.tree, current.pane);
    const zoom = zoomedGroup(layout.tree);
    const selected = !!current && group?.active === current.pane && !folded(layout, current.pane);
    const active = embedded === p
      ? sidebarVisible && !closed
      : selected && (!zoom || zoom === group);
    const pressed = current?.dialog
      ? layout.activeDialog === current.pane
      : dedicated ? active : !!current || (embedded === p && active);
    const title = dedicated && pressed ? t("hideNamed", name) : current && active ? t("closeNamed", name) : name;
    const Icon = p.icon;
    const props = {
      "aria-pressed": p.tabs === "one" ? pressed : undefined,
      "data-focused": active || undefined,
      title,
      onClick(event: React.MouseEvent<HTMLButtonElement>) {
        if (embedded === p && active) setClosed(true);
        else if (dedicated && pressed && current) edit((l) => hideTerminal(l, current.pane));
        else if (current && active) edit((l) => close(l, [current.pane]));
        else {
          if (embedded !== p) event.currentTarget.blur();
          openTool(p);
        }
      },
    };
    return dedicated ? (
      <Button {...props} data-studio-terminal="" hierarchy="tertiary" density="compact" iconStart={<Icon />}>
        {name}
      </Button>
    ) : (
      <IconButton {...props} key={p.part} data-studio-tool={p.part} aria-label={name}>
        <Icon />
      </IconButton>
    );
  }
  return (
    <>
      {rail && createPortal(<div className={styles.tools}>{visible.map((p) => tool(p))}</div>, rail)}
      {terminalSlot && terminalTool && createPortal(tool(terminalTool), terminalSlot)}
    </>
  );
}
