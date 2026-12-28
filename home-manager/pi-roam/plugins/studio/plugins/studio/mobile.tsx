import { IconButton, Tabs } from "@earendil-works/elanor-react";
import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  AppsIcon,
  LayersIcon,
  ForumIcon,
  RowSheet,
  RowList,
  RowHeading,
  ChoiceRow,
  ChatBubbleIcon,
  CloseIcon,
  createPortal,
  useMessages,
  useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { groupOf, type Pane, type PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import type { Side } from "./lower.tsx";
import { chat, close, toggleMobilePin, selectMobile, type Layout } from "./panels.ts";
import { messages } from "./plugin.ts";
import { Disclosure, type useShortcuts } from "./tools.tsx";
import styles from "./mobile.module.css";

export type Drawer = {
  button: HTMLDivElement | null;
  customize: HTMLDivElement | null;
  shown: boolean;
  show: (visible: boolean) => void;
};

type SheetContent = (dismiss: (afterClose?: () => void) => void) => ReactNode;
const icons = { sessions: ForumIcon, tabs: LayersIcon, views: AppsIcon };
export function Sheet({
  name,
  title,
  trigger,
  placeTrigger,
  children,
  count,
}: {
  name: keyof typeof icons;
  title: string;
  trigger?: ReactNode;
  count?: number;
  placeTrigger?: (button: ReactNode) => ReactNode;
  children: SheetContent;
}) {
  const [open, setOpen] = useState(false);
  // A second dialog (New…) must not compete with RowSheet for focus or history.
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const Icon = icons[name];
  const props = {
    "data-studio-sheet": name,
    "aria-label": count === undefined ? title : `${title} (${count})`,
    "aria-haspopup": "dialog" as const,
    "aria-expanded": open,
    onClick: () => setOpen(true),
  };
  return (
    <>
      {placeTrigger ? (
        placeTrigger(
          <button type="button" className={styles.phoneTitle} {...props}>
            {trigger}
          </button>,
        )
      ) : (
        <IconButton {...props}>
          <Icon />
          {count !== undefined && <span className={styles.count}>{count}</span>}
        </IconButton>
      )}
      {open ? (
        <RowSheet
          Icon={Icon}
          title={title}
          line={null}
          data={{ "data-studio-list": name }}
          onClose={() => {
            setOpen(false);
            const action = afterClose.current;
            afterClose.current = undefined;
            action?.();
          }}
        >
          {({ close }) =>
            children((action) => {
              afterClose.current = action;
              close();
            })
          }
        </RowSheet>
      ) : name === "sessions" ? (
        // Closed tabs still check workspace accessibility and prune stale sessions.
        <div hidden>{children(() => {})}</div>
      ) : null}
    </>
  );
}

// The public icon set doesn't include a pushpin.
function PinIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 3h8l-1 2v5l3 3v2H6v-2l3-3V5z M12 15v6" />
    </svg>
  );
}

export function MobileNavigation({
  rail,
  layout,
  edit,
  panes,
  active,
  shortcuts,
  embedded,
  launch,
  extra,
}: {
  rail: HTMLDivElement | null;
  layout: Layout;
  edit: (f: (old: Layout) => Layout) => void;
  panes: Pane[];
  active: Pane;
  shortcuts: ReturnType<typeof useShortcuts>;
  embedded?: Side;
  launch: (entry: Side) => void;
  extra: SheetContent;
}) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const visible = shortcuts.visible.filter((entry) => entry !== embedded);
  const others = shortcuts.entries.filter(
    (entry) => entry !== embedded && shortcuts.omit.includes(entry.part),
  );
  const lastTap = useRef<{ id: PaneId; time: number } | null>(null);
  const order = new Map(layout.mobile?.map((id, i) => [id, i]));
  const rank = (p: Pane) => order.get(p.pane) ?? Infinity;
  const tabs = panes.filter((p) => p.pane !== chat).sort((a, b) => rank(a) - rank(b));
  const select = (id: PaneId) => edit((l) => selectMobile(l, id));
  const pending = (id: PaneId) =>
    (groupOf(layout.tree, id) ?? (layout.floating && groupOf(layout.floating.tree, id)))?.pending === id;
  const pinned = (layout.mobilePins ?? []).flatMap((id) => tabs.filter((p) => p.pane === id));
  const othersOpen = tabs.filter((p) => !pinned.includes(p));
  const temporary = active.pane !== chat && !pinned.includes(active);
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const reveal = () => {
      const selected = el.querySelector<HTMLElement>("[data-current]");
      if (!selected) return;
      const box = el.getBoundingClientRect(),
        tab = selected.getBoundingClientRect();
      if (tab.left < box.left) el.scrollLeft += tab.left - box.left;
      else if (tab.right > box.right) el.scrollLeft += tab.right - box.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    for (const tab of el.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [active.pane, layout.mobilePins, rail]);
  const toggle = (id: PaneId) => edit((l) => toggleMobilePin(l, id));
  function pinButton(id: PaneId, fixed: boolean) {
    return (
      <IconButton
        className={styles.pin}
        aria-pressed={fixed}
        data-studio-pin={id}
        aria-label={fixed ? t("unpin") : t("pin")}
        onClick={() => toggle(id)}
      >
        <PinIcon />
      </IconButton>
    );
  }
  function closeButton(p: Pane) {
    return (
      <IconButton
        data-studio-close-view={p.pane}
        aria-label={typeof p.title === "string" ? `${t("close")}: ${p.title}` : t("close")}
        onClick={() => edit((l) => close(l, [p.pane]))}
      >
        <CloseIcon />
      </IconButton>
    );
  }
  function row(p: Pane, fixed: boolean, dismiss: () => void) {
    return (
      <div key={p.pane} className={styles.mobileRow}>
        <RowList>
          <ChoiceRow
            data={{ "data-studio-open-view": p.pane }}
            Icon={p.icon}
            current={p === active}
            name={p.title}
            description={pending(p.pane) ? t("preview") : undefined}
            onChoose={() => {
              dismiss();
              select(p.pane);
            }}
          />
        </RowList>
        {pinButton(p.pane, fixed)}
        {closeButton(p)}
      </div>
    );
  }
  return (
    rail &&
    createPortal(
      <>
        <Tabs.Root className={styles.tabs} value={active.pane}>
          <Tabs.List className={styles.list} aria-label={t("views")}>
            <div className={styles.shortcut} data-current={active.pane === chat || undefined}>
              <Tabs.Tab value={chat} className={styles.tab} data-studio-back="" onClick={() => select(chat)}>
                {t("chat")}
              </Tabs.Tab>
            </div>
            <div className={styles.strip} ref={strip}>
              {(temporary ? [...pinned, active] : pinned).map((p) => {
                const transient = temporary && p === active;
                return (
                  <div
                    key={p.pane}
                    className={styles.shortcut}
                    data-current={p === active || undefined}
                    data-temporary={transient || undefined}
                  >
                    <Tabs.Tab
                      value={p.pane}
                      className={styles.tab}
                      data-studio-shortcut={p.pane}
                      data-studio-preview={pending(p.pane) ? "" : undefined}
                      aria-current={p === active || undefined}
                      onClick={(e) => {
                        if (!transient) {
                          select(p.pane);
                          return;
                        }
                        const last = lastTap.current;
                        if (last?.id === p.pane && e.timeStamp - last.time < 400) {
                          toggle(p.pane);
                          lastTap.current = null;
                        } else lastTap.current = { id: p.pane, time: e.timeStamp };
                      }}
                    >
                      {p.icon && <p.icon />}
                      <span className={styles.label}>{p.title}</span>
                    </Tabs.Tab>
                    {transient && pinButton(p.pane, false)}
                    {closeButton(p)}
                  </div>
                );
              })}
            </div>
          </Tabs.List>
        </Tabs.Root>
        <Sheet name="tabs" title={t("openTabs")} count={tabs.length}>
          {(dismiss) =>
            tabs.length ? (
              <>
                {pinned.length > 0 && <RowHeading>{t("pinned")}</RowHeading>}
                {pinned.map((p) => row(p, true, dismiss))}
                {pinned.length > 0 && othersOpen.length > 0 && <RowHeading>{t("otherTabs")}</RowHeading>}
                {othersOpen.map((p) => row(p, false, dismiss))}
              </>
            ) : (
              <p>{t("emptyPanel")}</p>
            )
          }
        </Sheet>
        <Sheet name="views" title={t("views")}>
          {(dismiss) => {
            const tool = (p: Side) => (
              <ChoiceRow
                key={p.part}
                Icon={p.icon}
                data={{ "data-studio-tool": p.part }}
                name={text(p.title)}
                onChoose={() => {
                  dismiss();
                  launch(p);
                }}
              />
            );
            return (
              <>
                <RowList>
                  <ChoiceRow
                    Icon={ChatBubbleIcon}
                    name={t("chat")}
                    onChoose={() => {
                      dismiss();
                      select(chat);
                    }}
                  />
                  {visible.map(tool)}
                </RowList>
                {!!others.length && (
                  <Disclosure name="more" label={t("otherViews")}>
                    <RowList>{others.map(tool)}</RowList>
                  </Disclosure>
                )}
                {extra(dismiss)}
              </>
            );
          }}
        </Sheet>
      </>,
      rail,
    )
  );
}
