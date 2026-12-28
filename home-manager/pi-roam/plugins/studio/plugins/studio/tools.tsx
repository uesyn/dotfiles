import { Button, IconButton } from "@earendil-works/elanor-react";
import { slots, glyphs, useDefaults, useIcons, useReset } from "./preferences.tsx";
import {
  createPortal,
  usePageSlot,
  useMessageText,
  useMessages,
  ExpandMoreIcon,
  ExpandLessIcon,
  ChoiceRow,
  SettingsIcon,
  ArrowUpwardIcon,
  ArrowDownwardIcon,
  RowSheet,
  RowList,
  PickRow,
  SwitchRow,
  ActionRow,
  CloseIcon,
  ChatBubbleIcon,
} from "@earendil-works/pi-roam/v1/web";
import { groupOf, zoomedGroup } from "@earendil-works/pi-roam/v1/web/layout";

import { useState, type ReactNode } from "react";
import { find, regions, hidden as folded, toggle, close, type Layout } from "./panels.ts";
import { messages } from "./plugin.ts";

import type { Side } from "./lower.tsx";
import type { Placement, Edge } from "./placement.ts";
import { files, explorer, changes, terminal, vcs, zones, moveTool, type Zone } from "./view-preferences.ts";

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
export function useShortcuts(menu: Side[], placement: Placement) {
  const { activityBar } = useDefaults();
  const entries = [...menu];
  const [hidden, hide] = usePageSlot(slots.hidden);
  const [order, sort] = usePageSlot(slots.order);
  const tree = placement.left === explorer && menu.some((p) => p.part === explorer);
  const review = placement.plans.right.targets.some((p) => p.part === changes);
  // A stock tool explicitly placed in another zone isn't a duplicate.
  const assigned = (id: string) =>
    placement.left === id ||
    zones.some((z) => !placement.plans[z].automatic && placement.plans[z].targets.some((p) => p.part === id));
  const duplicates = [...(tree ? [files] : []), ...(review ? [vcs] : [])];
  const omit = hidden ?? activityBar?.hidden ?? duplicates.filter((id) => !assigned(id));
  const sequence =
    order ??
    activityBar?.order ??
    (tree || review ? [tree ? explorer : files, review ? changes : vcs, terminal] : []);
  const rank = (part: string) =>
    sequence.includes(part) ? sequence.indexOf(part) : sequence.length + (part === files ? 0 : 1);
  entries.sort((a, b) => rank(a.part) - rank(b.part));
  const visible = entries.filter((e) => !omit.includes(e.part));
  return { entries, visible, omit, hide, sequence, sort };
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
  revealSidebar,
  sidebarVisible,
  openTool,
  phone,
}: Targets & {
  shortcuts: ReturnType<typeof useShortcuts>;
  layout: Layout;
  edit: (f: (l: Layout) => Layout) => void;
  placement: Placement;
  embedded: Side | undefined;
  openTool: (p: Side) => void;
  phone: boolean;
}) {
  const text = useMessageText();
  const { t } = useMessages(messages);
  const { sessions } = useDefaults();
  const [branchChoice, setBranches] = usePageSlot(slots.showBranches);
  const branches = branchChoice ?? sessions?.showBranches ?? true;
  const { entries, visible, omit, hide, sequence, sort } = shortcuts;
  const icons = useIcons();
  const reset = useReset();
  const [customizing, setCustomizing] = useState(false);
  const singles = entries.filter((p) => p.tabs === "one");
  const { left, chooseLeft, closed, setClosed, options, plans, assign } = placement;
  const areas = regions(layout.tree);
  if (!rail) return null;
  function edgeName(edge: Zone) {
    return t(
      (
        {
          floating: "floatingView",
          right: "rightView",
          bottom: "bottomView",
          center: "centerView",
          below: "rightLower",
        } as const
      )[edge],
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
      {createPortal(
        <>
          {!phone && <div className={styles.tools}>{visible.map((p) => tool(p))}</div>}
          {phone ? (
            <Button hierarchy="tertiary" aria-label={t("tools")} onClick={() => setCustomizing(true)}>
              {t("tools")}
            </Button>
          ) : (
            <IconButton
              data-studio-show-branches={String(branches)}
              aria-label={t("tools")}
              title={t("tools")}
              onClick={() => setCustomizing(true)}
            >
              <ExpandMoreIcon />
            </IconButton>
          )}
        </>,
        rail,
      )}
      {customizing && (
        <RowSheet
          Icon={SettingsIcon}
          title={t("tools")}
          line={null}
          data={{ "data-studio-layout": "" }}
          onClose={() => setCustomizing(false)}
        >
          {() => (
            <>
              <RowList>
                <PickRow
                  label={t("lower")}
                  data={{ "data-studio-picker": "filer" }}
                  value={left}
                  description={
                    !phone && singles.some((p) => p.part === left) && !embedded ? t("nativeTab") : undefined
                  }
                  options={[
                    { value: "", label: t("off") },
                    ...singles.map((p) => ({ value: p.part, label: text(p.title) })),
                  ]}
                  onPick={(value) => {
                    chooseLeft(value);
                    if (value && !phone) revealSidebar();
                  }}
                />
              </RowList>
              {!phone && (
                <>
                  {zones.map((edge) => {
                    const { targets, automatic } = plans[edge];
                    const available = options.filter((p) => !targets.includes(p));
                    return (
                      <section key={edge} aria-label={edgeName(edge)}>
                        <RowList>
                          <PickRow
                            data={{ "data-studio-picker": edge }}
                            label={edgeName(edge)}
                            value=""
                            placeholder={`+ ${t("addTab")}`}
                            options={available.map((p) => {
                              const other = zones.find((z) => z !== edge && plans[z].targets.includes(p));
                              return {
                                value: p.part,
                                label: text(p.title) + (other ? ` ← ${edgeName(other)}` : ""),
                              };
                            })}
                            onPick={available.length ? (part) => assign(edge, part, true) : undefined}
                          />
                        </RowList>
                        <div className={styles.chips}>
                          {edge === "center" && (
                            <span>
                              <ChatBubbleIcon />
                              {t("chat")}
                            </span>
                          )}
                          {targets.map((p) => (
                            <span key={p.part} data-studio-assigned={p.part}>
                              <p.icon />
                              {text(p.title)}
                              {automatic ? (
                                <small>{t("native")}</small>
                              ) : (
                                <IconButton
                                  aria-label={`${t("removeTab")}: ${text(p.title)}`}
                                  onClick={() => assign(edge, p.part, false)}
                                >
                                  <CloseIcon />
                                </IconButton>
                              )}
                            </span>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                  <p className={styles.hint}>{t("multi")}</p>
                </>
              )}
              <Disclosure name="shortcuts" label={t("shortcuts")}>
                {entries.map((p, i) => {
                  const name = text(p.title);
                  return (
                    <div className={styles.reorder} key={p.part}>
                      <RowList>
                        <SwitchRow
                          label={name}
                          checked={!omit.includes(p.part)}
                          onChange={(on) => hide(on ? omit.filter((x) => x !== p.part) : [...omit, p.part])}
                        />
                      </RowList>
                      <IconButton
                        aria-label={`${t("moveUp")}: ${name}`}
                        disabled={!i}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUpwardIcon />
                      </IconButton>
                      <IconButton
                        aria-label={`${t("moveDown")}: ${name}`}
                        disabled={i === entries.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDownwardIcon />
                      </IconButton>
                    </div>
                  );
                })}
              </Disclosure>
              <RowList>
                <SwitchRow
                  label={t("branches")}
                  checked={branches}
                  data={{ "data-studio-branches": "" }}
                  onChange={setBranches}
                />
              </RowList>
              <Disclosure name="icons" label={t("icons")}>
                <RowList>
                  {entries.map((p) => (
                    <PickRow
                      key={p.part}
                      data={{ "data-studio-picker": `icon:${p.part}` }}
                      label={
                        <span className={styles.iconName}>
                          <p.icon />
                          {text(p.title)}
                        </span>
                      }
                      value={icons.choice(p.part)}
                      onPick={(value) => icons.set(p.part, value)}
                      options={[
                        {
                          value: "",
                          label:
                            t("auto") + (icons.defaults?.[p.part] ? ` (${t(icons.defaults[p.part]!)})` : ""),
                        },
                        { value: "native", label: t("nativeIcon") },
                        ...Object.keys(glyphs).map((k) => ({ value: k, label: t(k as keyof typeof glyphs) })),
                      ]}
                    />
                  ))}
                </RowList>
              </Disclosure>
              <RowList>
                <ActionRow label={t("reset")} data={{ "data-studio-reset": "" }} onChoose={reset} />
              </RowList>
            </>
          )}
        </RowSheet>
      )}
      {!phone &&
        panels &&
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
