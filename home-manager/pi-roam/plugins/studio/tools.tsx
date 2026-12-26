import { arr, str, type SessionId } from "@earendil-works/pi-roam/v1";
import {
  createPortal,
  plugin,
  usePageSlot,
  useMessageText,
  useMessages,
  useRegistry,
  ExpandMoreIcon,
  FolderIcon,
  CallSplitIcon,
  ChatBubbleIcon,
  ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame, useSessionTabs, type SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { createContext, useContext, useLayoutEffect, useState, useId } from "react";
import { messages } from "./plugin.ts";
import { showBranches } from "./workspace.tsx";
import { usePanels } from "./panels.ts";
import styles from "./layout.module.css";

const web = plugin("local.studio");
const preferred = web.pageSlot<string>("explorer", {
  initial: "pi.files.pane",
  stored: { version: 1, schema: str() },
});
const hidden = web.pageSlot<string[]>("hidden-tools", {
  initial: [],
  stored: { version: 1, schema: arr(str()) },
});
const order = web.pageSlot<string[]>("tool-order", {
  initial: [],
  stored: { version: 1, schema: arr(str()) },
});
const icons = web.pageSlot<string[]>("tool-icons", {
  initial: [],
  stored: { version: 1, schema: arr(str()) },
});
const glyphs = { folder: FolderIcon, branch: CallSplitIcon, chat: ChatBubbleIcon, columns: ViewColumn2Icon };
const files = "pi.files.pane",
  terminal = "pi.terminals.pane";
type Targets = { session: SessionId; rail: HTMLDivElement | null; panels: HTMLDivElement | null };
const Tools = createContext<(Targets & { tabs: SessionTabs | undefined }) | null>(null);
const Report = createContext<((tabs: SessionTabs | undefined) => void) | null>(null);

// The frame header can open views even without Send. Only the transcript's
// composer is inside the native SessionTabs provider.
export function TabReporter() {
  const report = useContext(Report);
  const tabs = useSessionTabs();
  useLayoutEffect(() => {
    if (!report || !tabs) return;
    report(tabs);
    return () => report(undefined);
  }, [report, tabs]);
  return null;
}
export function Frame({ rail, panels, session }: Targets) {
  const [tabs, report] = useState<SessionTabs>();
  return (
    <Tools.Provider value={{ rail, panels, tabs, session }}>
      <Report.Provider value={report}>
        <SessionFrame session={session} />
      </Report.Provider>
    </Tools.Provider>
  );
}
export function Header() {
  const tools = useContext(Tools);
  return tools?.rail ? <Actions {...tools} /> : null;
}
export function PanelIcon({ edge }: { edge: "left" | "right" | "bottom" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="3" width="16" height="14" rx="2" />
      <path d={edge === "left" ? "M7 3v14" : edge === "right" ? "M13 3v14" : "M2 12h16"} />
    </svg>
  );
}
function Actions({ rail, panels, tabs, session }: Targets & { tabs: SessionTabs | undefined }) {
  const side = useSessionSide();
  const layout = usePanels(session, tabs);
  const parts = useRegistry(SessionParts);
  const text = useMessageText();
  const { t } = useMessages(messages);
  const [branches, setBranches] = usePageSlot(showBranches);
  const [first, pick] = usePageSlot(preferred);
  const [omit, hide] = usePageSlot(hidden);
  const [sequence, sort] = usePageSlot(order);
  const [overrides, change] = usePageSlot(icons);
  const id = useId();
  if (!rail || !side || !parts) return null;
  const entries = parts.flatMap((p) => (p.slot === "side" && p.opens === "menu" ? [p] : []));
  const rank = (part: string) => (sequence.includes(part) ? sequence.indexOf(part) : sequence.length);
  entries.sort((a, b) => rank(a.part) - rank(b.part));
  const pin = entries.find((p) => p.part === first);
  const ordered = pin ? [pin, ...entries.filter((e) => e !== pin)] : entries;
  const visible = ordered.filter((e) => !omit.includes(e.part));
  function move(i: number, step: number) {
    const ids = ordered.map((e) => e.part);
    ids.splice(i + step, 0, ...ids.splice(i, 1));
    pick("");
    sort(ids);
  }
  function panel(edge: "bottom" | "right", part: string) {
    const name = t(edge);
    const available = entries.some((e) => e.part === part);
    const visible = layout.visible(edge);
    // An open singleton is absent from Chat’s add menu. Respect its placement.
    const elsewhere = !layout.has(edge) && available && tabs && !tabs.entries.some((e) => e.part === part);
    return (
      <button
        type="button"
        data-studio-panel={part}
        aria-label={name}
        title={elsewhere ? t("placed") : name}
        aria-pressed={visible}
        disabled={elsewhere || (!available && !layout.has(edge))}
        onClick={() => layout.toggle(edge, part, () => side?.open({ part }))}
      >
        <PanelIcon edge={edge} />
      </button>
    );
  }
  function tool(p: (typeof entries)[number]) {
    const name = text(p.title);
    // Pane IDs are opaque. Only toggle an unambiguous singleton; never
    // close file editors, things, or a view with a custom tab title.
    const matches = tabs?.views.filter((v) => v.kind === "part" && v.icon === p.icon && v.title === name);
    const current =
      p.tabs === "one" &&
      matches?.length === 1 &&
      entries.filter((e) => e.icon === p.icon && text(e.title) === name).length === 1
        ? matches[0]
        : undefined;
    const toggle = current?.shown;
    const custom = overrides.find((value) => value.startsWith(p.part + ":"))?.slice(p.part.length + 1);
    const Icon =
      Object.entries(glyphs).find(([key]) => key === custom)?.[1] ??
      (p.part === "local.worktrees.worktrees" ? ViewColumn2Icon : p.icon);
    return (
      <button
        type="button"
        key={p.part}
        data-studio-tool={p.part}
        data-studio-explorer={p === pin ? p.part : undefined}
        aria-label={name}
        aria-pressed={tabs && p.tabs === "one" ? !!current : undefined}
        data-focused={current?.shown || undefined}
        title={current && toggle ? `${t("close")}: ${name}` : name}
        onClick={() => {
          if (tabs && current) {
            if (toggle && current.closable) tabs.close([current.pane]);
            else tabs.show(current.pane);
          } else side?.open({ part: p.part });
        }}
      >
        <Icon />
      </button>
    );
  }
  return (
    <>
      {createPortal(
        <>
          <div className={styles.tools}>{visible.map((p) => tool(p))}</div>
          <button type="button" aria-label={t("tools")} title={t("tools")} popoverTarget={id}>
            <ExpandMoreIcon />
          </button>
          <div popover="auto" id={id} className={styles.preferences} aria-label={t("tools")}>
            <strong>{t("tools")}</strong>
            <label>
              <input
                type="checkbox"
                checked={branches}
                onChange={(e) => setBranches(e.currentTarget.checked)}
              />
              {t("branches")}
            </label>
            <label>
              {t("view")}
              <select
                aria-label={t("view")}
                value={pin?.part ?? ""}
                onChange={(e) => {
                  const part = e.currentTarget.value;
                  pick(part);
                  hide(omit.filter((x) => x !== part));
                }}
              >
                <option value="">{t("none")}</option>
                {entries.map((p) => (
                  <option key={p.part} value={p.part}>
                    {text(p.title)}
                  </option>
                ))}
              </select>
            </label>
            {ordered.map((p, i) => {
              const name = text(p.title);
              const key = p.part + ":";
              return (
                <div key={p.part}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!omit.includes(p.part)}
                      onChange={(e) =>
                        hide(e.currentTarget.checked ? omit.filter((x) => x !== p.part) : [...omit, p.part])
                      }
                    />
                    {name}
                  </label>
                  <select
                    aria-label={`${t("icon")}: ${name}`}
                    value={overrides.find((x) => x.startsWith(key))?.slice(key.length) ?? ""}
                    onChange={(e) =>
                      change([...overrides.filter((x) => !x.startsWith(key)), key + e.currentTarget.value])
                    }
                  >
                    <option value="">{t("auto")}</option>
                    {Object.keys(glyphs).map((k) => (
                      <option key={k} value={k}>
                        {t(k as keyof typeof glyphs)}
                      </option>
                    ))}
                  </select>
                  <button type="button" aria-label={`↑ ${name}`} disabled={!i} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`↓ ${name}`}
                    disabled={i === entries.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </div>
              );
            })}
          </div>
        </>,
        rail,
      )}
      {panels &&
        createPortal(
          <>
            {panel("bottom", terminal)}
            {panel("right", files)}
          </>,
          panels,
        )}
    </>
  );
}
