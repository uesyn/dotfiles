import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import {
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
import { useShortcuts } from "./tools.tsx";
import styles from "./layout.module.css";

export type Drawer = {
  button: HTMLDivElement | null;
  customize: HTMLDivElement | null;
  shown: boolean;
  show: (visible: boolean) => void;
};

// Keep the contents mounted even when closed: the session tabs also track
// accessibility and prune unavailable workspaces in the background.
export function Sheet({
  name,
  title,
  trigger,
  placeTrigger,
  children,
}: {
  name: string;
  title: string;
  trigger: ReactNode;
  placeTrigger?: (button: ReactNode) => ReactNode;
  children: (dismiss: () => void) => ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useMessages(messages);
  const dismiss = () => ref.current?.hidePopover();
  const button = (
    <button
      type="button"
      className={placeTrigger ? styles.phoneTitle : undefined}
      data-studio-sheet={name}
      aria-label={title}
      aria-haspopup="dialog"
      popoverTarget={id}
    >
      {trigger}
    </button>
  );
  return (
    <>
      {placeTrigger ? placeTrigger(button) : button}
      <div ref={ref} className={styles.sheet} popover="auto" id={id} role="dialog" aria-label={title}>
        <header>
          <strong>{title}</strong>
          <button type="button" onClick={dismiss} aria-label={t("close")}>
            <CloseIcon />
          </button>
        </header>
        {children(dismiss)}
      </div>
    </>
  );
}

function SymbolIcon({ kind }: { kind: "pin" | "views" | "tabs" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path
        d={
          kind === "pin"
            ? "M8 3h8l-1 2v5l3 3v2H6v-2l3-3V5z M12 15v6"
            : kind === "tabs"
              ? "M4 16V5a2 2 0 0 1 2-2h10 M9 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"
              : "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z"
        }
      />
    </svg>
  );
}

export function MobileNavigation({
  rail,
  layout,
  edit,
  panes,
  active,
  entries,
  launch,
  extra,
}: {
  rail: HTMLDivElement | null;
  layout: Layout;
  edit: (f: (old: Layout) => Layout) => void;
  panes: Pane[];
  active: Pane;
  entries: Side[];
  launch: (entry: Side) => void;
  extra: (dismiss: () => void) => ReactNode;
}) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const { visible, entries: all } = useShortcuts(entries);
  const others = all.filter((entry) => !visible.includes(entry));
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
    return () => observer.disconnect();
  }, [active.pane, layout.mobilePins, rail]);
  const toggle = (id: PaneId) => edit((l) => toggleMobilePin(l, id));
  function pinButton(id: PaneId, fixed: boolean) {
    return (
      <button
        type="button"
        aria-pressed={fixed}
        data-studio-pin={id}
        aria-label={fixed ? t("unpin") : t("pin")}
        onClick={() => toggle(id)}
      >
        <SymbolIcon kind="pin" />
      </button>
    );
  }
  function closeButton(p: Pane) {
    return (
      <button
        type="button"
        data-studio-close-view={p.pane}
        aria-label={typeof p.title === "string" ? `${t("close")}: ${p.title}` : t("close")}
        onClick={() => edit((l) => close(l, [p.pane]))}
      >
        <CloseIcon />
      </button>
    );
  }
  function row(p: Pane, fixed: boolean, dismiss: () => void) {
    return (
      <div key={p.pane} className={styles.mobileRow} data-active={p === active || undefined}>
        <button
          type="button"
          data-studio-open-view={p.pane}
          aria-current={p === active || undefined}
          onClick={() => {
            dismiss();
            select(p.pane);
          }}
        >
          {p.icon && <p.icon />}
          <span className={styles.label}>{p.title}</span>
          {pending(p.pane) && <small>{t("preview")}</small>}
        </button>
        {pinButton(p.pane, fixed)}
        {closeButton(p)}
      </div>
    );
  }
  return (
    rail &&
    createPortal(
      <>
        <button
          type="button"
          className={styles.phoneChat}
          data-studio-back=""
          aria-current={active.pane === chat || undefined}
          onClick={() => select(chat)}
        >
          {t("chat")}
        </button>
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
                <button
                  type="button"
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
                </button>
                {transient && pinButton(p.pane, false)}
                {closeButton(p)}
              </div>
            );
          })}
        </div>
        <Sheet
          name="tabs"
          title={t("openTabs")}
          trigger={
            <>
              <SymbolIcon kind="tabs" />
              <small className={styles.count}>{tabs.length}</small>
            </>
          }
        >
          {(dismiss) =>
            tabs.length ? (
              <>
                {pinned.length > 0 && <h3>{t("pinned")}</h3>}
                {pinned.map((p) => row(p, true, dismiss))}
                {pinned.length > 0 && othersOpen.length > 0 && <h3>{t("otherTabs")}</h3>}
                {othersOpen.map((p) => row(p, false, dismiss))}
              </>
            ) : (
              <p>{t("emptyPanel")}</p>
            )
          }
        </Sheet>
        <Sheet name="views" title={t("views")} trigger={<SymbolIcon kind="views" />}>
          {(dismiss) => {
            const tool = (p: Side) => (
              <button
                type="button"
                key={p.part}
                data-studio-tool={p.part}
                onClick={() => {
                  dismiss();
                  launch(p);
                }}
              >
                <p.icon />
                <span>{text(p.title)}</span>
              </button>
            );
            return (
              <>
                <div className={styles.tiles}>
                  <button
                    type="button"
                    onClick={() => {
                      dismiss();
                      select(chat);
                    }}
                  >
                    <ChatBubbleIcon />
                    <span>{t("chat")}</span>
                  </button>
                  {visible.map(tool)}
                </div>
                {!!others.length && (
                  <details>
                    <summary>{t("otherViews")}</summary>
                    <div className={styles.tiles}>{others.map(tool)}</div>
                  </details>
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
