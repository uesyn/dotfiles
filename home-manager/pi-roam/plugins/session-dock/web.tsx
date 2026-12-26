import { Translations, bool, defineFacet, num, str } from "@earendil-works/pi-roam/v1";
import {
  Components,
  thingPage,
  SmartToyIcon,
  componentOf,
  plugin,
  useMessageText,
  useNarrowViewport,
  usePageSlot,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { DockSettings, messages } from "./settings.ts";
import { Make, Preferences, useDockSettings } from "./preferences.tsx";
import { Toolbar } from "./toolbar.tsx";
import {
  SessionCommands,
  type SessionCommandsProps,
  type SessionPart,
  SessionParts,
  useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./dock.module.css";

const web = plugin("local.session-dock");
const Height = web.pageSlot<number>("height", {
  initial: 0,
  stored: { version: 1, schema: num() },
});
const Width = web.pageSlot<number>("width", {
  initial: 0,
  stored: { version: 1, schema: num() },
});
const Folded = web.pageSlot<boolean>("folded", { initial: true, stored: { version: 1, schema: bool() } });
const RightFolded = web.pageSlot<boolean>("right-folded", {
  initial: true,
  stored: { version: 1, schema: bool() },
});
const BottomTab = web.pageSlot<string>("bottom-tab", { initial: "", stored: { version: 1, schema: str() } });
const RightTab = web.pageSlot<string>("right-tab", { initial: "", stored: { version: 1, schema: str() } });
const Selection = web.pageSlot<readonly string[]>("selection", { initial: [] });
type Entry = Extract<SessionPart, { slot: "side" }>;

export default defineFacet((_host, self) => {
  thingPage(self, DockSettings, {
    title: messages.message("title"),
    icon: SmartToyIcon,
    views: [],
    configuration: true,
    make: { component: Make },
    settings: { component: Preferences },
    hiddenLine: messages.message("hidden"),
  });
  self.contribute(Translations, messages.translations);
  self.contribute(Components, [componentOf(SessionCommands, FrameTools, { replaces: true })]);
});

// SessionCommands is outside Coding's SessionTabs provider. Watch only changes
// to the native pane shells, not text streamed into a transcript or terminal.
function useNativePanes(enabled: boolean) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [native, setNative] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!enabled) return;
    const area = anchor.current
      ?.closest("[data-coding-session]")
      ?.querySelector(":scope > [data-coding-area]");
    if (!area) return;
    const selector = "[data-pane-body], [data-pane-tab]";
    const update = () => {
      const ids = Array.from(
        area.querySelectorAll<HTMLElement>(selector),
        (n) => n.dataset.paneTab ?? n.dataset.pane ?? "",
      );
      ids.push(area.getAttribute("data-coding-area") ?? "");
      setNative((prev) => (prev.length === ids.length && prev.every((id, i) => ids[i] === id) ? prev : ids));
    };
    update();
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            r.type === "attributes" ||
            (!(r.target instanceof Element && r.target.closest("[data-pane-body]")) &&
              [...r.addedNodes, ...r.removedNodes].some(
                (n) => n instanceof Element && (n.matches(selector) || n.querySelector(selector)),
              )),
        )
      )
        update();
    });
    observer.observe(area, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-pane", "data-pane-tab", "data-coding-area"],
    });
    return () => observer.disconnect();
  }, [enabled]);
  return { anchor, native };
}

function useDock(
  session: SessionCommandsProps["session"],
  right: boolean,
  entries: Entry[],
  native: readonly string[],
) {
  const [folded, fold] = usePageSlot(right ? RightFolded : Folded, session);
  const [selected, select] = usePageSlot(right ? RightTab : BottomTab, session);
  const available = entries.filter((e) => !native.includes(`side:${e.part}`));
  const current = entries.find((e) => e.part === selected);
  const active = available.find((e) => e === current) ?? available[0];
  // A native tab takes priority. Don't unexpectedly open another view when it appears.
  const collapsed = folded || (current !== undefined && current !== active);
  const tabs = available.map((entry) => ({
    entry,
    part: entry.part,
    active: !collapsed && entry === active,
    toggle: () => {
      select(entry.part);
      fold(entry === active && !collapsed);
    },
  }));
  return { right, folded: collapsed, active, tabs, entries };
}

function FrameTools(props: SessionCommandsProps) {
  const config = useDockSettings(props.session);
  const side = useSessionSide();
  const parts = useRegistry(SessionParts);
  const narrow = useNarrowViewport();
  const { anchor, native } = useNativePanes(
    !!side && !!parts && !narrow && !!(config?.bottomEnabled || config?.rightEnabled),
  );
  const used = new Set<string>();
  const entries = (ids: readonly string[]) =>
    narrow
      ? []
      : ids.flatMap((id) => {
          if (used.has(id)) return [];
          used.add(id);
          const entry = parts?.find((p) => p.slot === "side" && p.part === id);
          return entry?.slot === "side" ? [entry] : [];
        });
  const right = useDock(props.session, true, entries(config?.rightEnabled ? config.rightItems : []), native);
  const bottom = useDock(
    props.session,
    false,
    entries(config?.bottomEnabled ? config.bottomItems : []),
    native,
  );
  if (!side || !parts) return null;
  return (
    <>
      <span hidden ref={anchor} />
      {parts.map((p) =>
        p.slot === "side" && p.commands ? <p.commands key={p.part} {...props} side={side} /> : null,
      )}
      {config?.shortcutsEnabled && <Toolbar settings={config} docks={[...right.tabs, ...bottom.tabs]} />}
      {config && bottom.entries.length > 0 && (
        <Dock defaultSize={config.bottomHeight} key={`bottom:${props.session}`} {...props} dock={bottom} />
      )}
      {config && right.entries.length > 0 && (
        <Dock defaultSize={config.rightWidth} key={`right:${props.session}`} {...props} dock={right} />
      )}
    </>
  );
}

function Dock({
  dock,
  defaultSize,
  ...props
}: SessionCommandsProps & { defaultSize: number; dock: ReturnType<typeof useDock> }) {
  const { right, folded, active, tabs } = dock;
  const [size, save] = usePageSlot(right ? Width : Height);
  const [preview, resize] = useState<number>();
  const extent = preview ?? (size || defaultSize);
  const panel = useRef<HTMLElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // A shortcut may select a tab outside the visible part of the tab strip.
    selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, folded, tabs.length]);
  const width = folded ? "28px" : `${extent}cqi`;
  useLayoutEffect(() => {
    if (!right || !active) return;
    const frame = panel.current?.closest<HTMLElement>("[data-coding-session]");
    if (!frame) return;
    frame.style.setProperty("--session-dock-width", width);
    return () => {
      frame.style.removeProperty("--session-dock-width");
    };
  }, [right, width, active]);
  const text = useMessageText();
  const name = (entry: Entry) => (entry.part === "pi.terminals.pane" ? "Terminal" : text(entry.title));
  const label = active ? name(active) : "";
  const grip = !folded && <Grip label={label} right={right} size={extent} save={save} resize={resize} />;
  return (
    <section
      ref={panel}
      hidden={!active}
      className={right ? styles.right : styles.dock}
      aria-label={label}
      data-dock={right ? "right" : "bottom"}
      data-folded={folded || undefined}
      style={right ? undefined : { flexBasis: folded ? 26 : `${extent}%` }}
    >
      {right && grip}
      <div className={styles.bar}>
        <div className={styles.tabs}>
          {tabs.map((tab) => (
            <button
              key={tab.part}
              ref={tab.entry === active ? selectedTab : undefined}
              type="button"
              aria-expanded={tab.active}
              data-dock-part={tab.part}
              onClick={tab.toggle}
            >
              <span aria-hidden>{right ? (tab.active ? "▸" : "◂") : tab.active ? "▾" : "▸"}</span>
              {name(tab.entry)}
            </button>
          ))}
        </div>
        {!right && grip}
      </div>
      {dock.entries.map((entry) => (
        <Body key={entry.part} {...props} entry={entry} active={!folded && active === entry} />
      ))}
    </section>
  );
}

// Mount a pane on first use. Hiding rather than unmounting keeps in-progress
// comments, terminal scrollback and each tab's own route intact.
function Body({
  entry,
  active,
  session,
  conversation,
}: SessionCommandsProps & { entry: Entry; active: boolean }) {
  const [piece, select] = usePageSlot(Selection, `${session}:${entry.part}`);
  const [visited, visit] = useState(active);
  useLayoutEffect(() => {
    if (active) visit(true);
  }, [active]);
  if (!visited && !active) return null;
  return (
    <div className={styles.content} hidden={!active} data-dock-body={entry.part}>
      <PaneShown value={active}>
        <entry.component session={session} conversation={conversation} piece={piece} onPiece={select} />
      </PaneShown>
    </div>
  );
}

function Grip({
  right,
  label,
  size,
  save,
  resize,
}: {
  right: boolean;
  label: string;
  size: number;
  save: (size: number) => void;
  resize: (size?: number) => void;
}) {
  const drag = useRef<{ id: number; start: number; initial: number; scale: number } | null>(null);
  const min = right ? 25 : 16;
  const max = right ? 65 : 70;
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)));
  function position(e: React.PointerEvent) {
    const d = drag.current;
    if (d?.id === e.pointerId)
      return clamp(d.initial + (d.start - (right ? e.clientX : e.clientY)) * d.scale);
  }
  return (
    <div
      className={styles.grip}
      role="separator"
      tabIndex={0}
      aria-label={`${label} ${right ? "width" : "height"}`}
      aria-orientation={right ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      onDoubleClick={() => save(0)}
      onKeyDown={(e) => {
        const grow = right ? "ArrowLeft" : "ArrowUp";
        if (e.key !== grow && e.key !== (right ? "ArrowRight" : "ArrowDown")) return;
        e.preventDefault();
        save(clamp(size + (e.key === grow ? 3 : -3)));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        const frame = e.currentTarget.closest("[data-coding-session]")?.getBoundingClientRect();
        if (!frame?.height || !frame.width) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          id: e.pointerId,
          start: right ? e.clientX : e.clientY,
          initial: size,
          scale: 100 / (right ? frame.width : frame.height),
        };
      }}
      onPointerMove={(e) => {
        const n = position(e);
        if (n !== undefined) resize(n);
      }}
      onPointerUp={(e) => {
        const n = position(e);
        if (n !== undefined) save(n);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        resize(undefined);
      }}
    />
  );
}
