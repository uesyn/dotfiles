import { slots, glyphs, useDefaults, useIcons, useReset } from "./preferences.tsx";
import {
  createPortal,
  usePageSlot,
  useMessageText,
  useMessages,
  ExpandMoreIcon,
  CloseIcon,
  ChatBubbleIcon,
} from "@earendil-works/pi-roam/v1/web";
import { groupOf, zoomedGroup } from "@earendil-works/pi-roam/v1/web/layout";

import { useId } from "react";
import { find, regions, hidden as folded, toggle, close, type Layout } from "./panels.ts";
import { MethodSettings } from "./session-providers.tsx";
import { messages } from "./plugin.ts";

import type { Side } from "./lower.tsx";
import type { Placement, Edge } from "./placement.ts";
import { files, zones, moveTool, type Zone } from "./view-preferences.ts";

import styles from "./layout.module.css";

export type Targets = {
  lower: HTMLDivElement | null;
  sidebarVisible: boolean;
  revealSidebar: () => void;
  rail: HTMLDivElement | null;
  panels: HTMLDivElement | null;
};
export function PanelIcon({ edge }: { edge: "left" | "right" | "bottom" | "above" | "below" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="3" width="16" height="14" rx="2" />
      {(edge === "above" || edge === "below") && (
        <rect x="12" y={edge === "above" ? 3 : 10} width="6" height="7" fill="currentColor" />
      )}
      <path
        d={
          edge === "above" || edge === "below"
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
export function Actions({
  rail,
  panels,
  entries: menu,
  layout,
  edit,
  placement,
  embedded,
  revealSidebar,
  sidebarVisible,
  openTool,
  phone,
}: Targets & {
  entries: Side[];
  layout: Layout;
  edit: (f: (l: Layout) => Layout) => void;
  placement: Placement;
  embedded: Side | undefined;
  openTool: (p: Side) => void;
  phone: boolean;
}) {
  const entries = [...menu];
  const text = useMessageText();
  const { t } = useMessages(messages);
  const { sessions, activityBar } = useDefaults();
  const [branchChoice, setBranches] = usePageSlot(slots.showBranches);
  const branches = branchChoice ?? sessions?.showBranches ?? true;
  const [hidden, hide] = usePageSlot(slots.hidden);
  const omit = hidden ?? activityBar?.hidden ?? [];
  const [order, sort] = usePageSlot(slots.order);
  const sequence = order ?? activityBar?.order ?? [];
  const icons = useIcons();
  const reset = useReset();
  const id = useId();
  const rank = (part: string) =>
    sequence.includes(part) ? sequence.indexOf(part) : sequence.length + (part === files ? 0 : 1);
  entries.sort((a, b) => rank(a.part) - rank(b.part));
  const visible = entries.filter((e) => !omit.includes(e.part));
  const singles = entries.filter((p) => p.tabs === "one");
  const { left, chooseLeft, closed, setClosed, options, plans, assign } = placement;
  const areas = regions(layout.tree);
  if (!rail) return null;
  function edgeName(edge: Zone) {
    return t(
      ({ right: "rightView", bottom: "bottomView", center: "centerView", below: "rightLower" } as const)[
        edge
      ],
    );
  }
  function move(i: number, step: number) {
    sort(
      moveTool(
        sequence,
        entries.map((e) => e.part),
        i,
        step,
      ),
    );
  }
  function panel(edge: Edge) {
    const targets =
      edge === "right" ? [...plans.right.targets, ...plans.below.targets] : plans.bottom.targets;
    const available = areas[edge].length > 0 || targets.some((p) => !find(layout, p));
    const name = t(edge);
    return (
      <button
        type="button"
        data-studio-panel={targets[0]?.part ?? ""}
        data-studio-edge={edge}
        aria-label={name}
        title={available ? name : targets.length ? t("placed") : t("noOpener")}
        aria-pressed={!!areas[edge].length && !layout.folded.includes(edge)}
        disabled={!available}
        onClick={(event) => {
          if (!areas[edge].length) event.currentTarget.blur();
          edit((l) => toggle(l, edge, plans));
        }}
      >
        <PanelIcon edge={edge} />
      </button>
    );
  }
  function tool(p: (typeof entries)[number]) {
    const name = text(p.title);
    const current = p.tabs === "one" ? find(layout, p) : undefined;
    const group = current && groupOf(layout.tree, current.pane);
    const zoom = zoomedGroup(layout.tree);
    const active =
      embedded === p
        ? sidebarVisible && !closed
        : !!current &&
          group?.active === current.pane &&
          (phone
            ? layout.focus === current.pane
            : !folded(layout, current.pane) && (!zoom || zoom === group));
    const Icon = p.icon;
    return (
      <button
        type="button"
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
            <header>
              <strong>{t("defaults")}</strong>
              <button type="button" popoverTarget={id} popoverTargetAction="hide" aria-label={t("done")}>
                <CloseIcon />
              </button>
            </header>
            <label>
              {t("lower")}
              <select
                aria-label={t("lower")}
                value={left}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  chooseLeft(v);
                  if (v && !phone) revealSidebar();
                }}
              >
                <option value="">{t("off")}</option>
                {singles.map((p) => (
                  <option key={p.part} value={p.part}>
                    {text(p.title)}
                  </option>
                ))}
              </select>
            </label>
            {!phone && singles.some((p) => p.part === left) && !embedded && <p>{t("nativeTab")}</p>}
            {zones.map((edge) => {
              const { targets, automatic } = plans[edge];
              const available = options.filter((p) => !targets.includes(p));
              return (
                <section className={styles.assignment} key={edge} aria-label={edgeName(edge)}>
                  <header>
                    {edge === "center" ? (
                      <ChatBubbleIcon />
                    ) : (
                      <PanelIcon edge={edge === "right" ? "above" : edge} />
                    )}
                    {edgeName(edge)}
                    <select
                      aria-label={`${t("addTab")}: ${edgeName(edge)}`}
                      data-studio-add-tab={edge}
                      value=""
                      disabled={!available.length}
                      onChange={(e) => {
                        if (e.currentTarget.value) assign(edge, e.currentTarget.value, true);
                      }}
                    >
                      <option value="" disabled>
                        + {t("addTab")}
                      </option>
                      {available.map((p) => {
                        const other = zones.find((z) => z !== edge && plans[z].targets.includes(p));
                        return (
                          <option key={p.part} value={p.part}>
                            {text(p.title)}
                            {other ? ` ← ${edgeName(other)}` : ""}
                          </option>
                        );
                      })}
                    </select>
                  </header>
                  <div className={styles.chips}>
                    {edge === "center" && (
                      <span>
                        <ChatBubbleIcon />
                        {t("chat")}
                      </span>
                    )}
                    {targets.map((p) => {
                      const Icon = p.icon;
                      return (
                        <span key={p.part} data-studio-assigned={p.part}>
                          <Icon />
                          {text(p.title)}
                          {automatic ? (
                            <small>{t("native")}</small>
                          ) : (
                            <button
                              type="button"
                              aria-label={`${t("removeTab")}: ${text(p.title)}`}
                              onClick={() => assign(edge, p.part, false)}
                            >
                              <CloseIcon />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            <p>{t("multi")}</p>
            <details>
              <summary>{t("shortcuts")}</summary>
              {entries.map((p, i) => {
                const name = text(p.title);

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
            </details>
            <details>
              <summary>{t("sessions")}</summary>
              <MethodSettings />
              <label>
                <input
                  data-studio-branches=""
                  type="checkbox"
                  checked={branches}
                  onChange={(e) => setBranches(e.currentTarget.checked)}
                />
                {t("branches")}
              </label>
            </details>
            <details>
              <summary>{t("icons")}</summary>
              {entries.map((p) => {
                const name = text(p.title);
                return (
                  <div key={p.part}>
                    <label>
                      <p.icon />
                      {name}{" "}
                      <select
                        aria-label={`${t("icon")}: ${name}`}
                        value={icons.choice(p.part)}
                        onChange={(e) => icons.set(p.part, e.currentTarget.value)}
                      >
                        <option value="">
                          {t("auto")}
                          {icons.defaults?.[p.part] ? ` (${t(icons.defaults[p.part]!)})` : ""}
                        </option>
                        <option value="native">{t("nativeIcon")}</option>
                        {Object.keys(glyphs).map((k) => (
                          <option key={k} value={k}>
                            {t(k as keyof typeof glyphs)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                );
              })}
            </details>
            <button data-studio-reset="" type="button" onClick={reset}>
              {t("reset")}
            </button>
          </div>
        </>,
        rail,
      )}
      {panels &&
        createPortal(
          <>
            {panel("bottom")}
            {panel("right")}
          </>,
          panels,
        )}
    </>
  );
}
