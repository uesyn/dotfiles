import { IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { SessionParts, type SessionPart } from "@earendil-works/pi-roam/v1/web/transcript";
import {
  useWorkspace,
  useRegistryHold,
  useAction,
  ErrorLine,
  NotAvailable,
  useNarrowViewport,
  useMessageText,
  useMessages,
  ArrowUpwardIcon,
  ArrowDownwardIcon,
  RowList,
  PickRow,
  SwitchRow,
  ActionRow,
  CloseIcon,
  ChatBubbleIcon,
} from "@earendil-works/pi-roam/v1/web";

import { iconNames, PersonalSettings, type Personal } from "./defaults.ts";
import { StudioDefaults, useDefaultsReady, useIcons, useReset, useBranches, glyphs } from "./preferences.tsx";
import { useDestinations } from "./placement.ts";
import { Disclosure, useShortcuts, useTools } from "./tools.tsx";
import { explorer, zones, moveTool, type Zone } from "./view-preferences.ts";
import { messages } from "./messages.ts";
import styles from "./tools.module.css";

function isGlyph(value: string): value is keyof typeof glyphs {
  return Object.hasOwn(glyphs, value);
}

export function StudioPreferences() {
  const home = useWorkspace(PI_WORKSPACE, ["info"]);
  if (home.kind === "failed") return <ErrorLine text={home.error} />;
  if (home.kind === "unavailable") return <NotAvailable />;
  if (home.kind !== "ready") return null;
  return (
    <StudioDefaults pi={home.held.data.info.workspace}>
      <Editor />
    </StudioDefaults>
  );
}
function Editor() {
  const parts = useRegistryHold(SessionParts);
  const ready = useDefaultsReady();
  if (!ready) return <NotAvailable />;
  if (parts.kind === "failed") return <ErrorLine text={parts.error} />;
  return parts.kind === "ready" ? <Rows parts={parts.value} /> : null;
}
function Rows({ parts }: { parts: readonly SessionPart[] }) {
  const { menu, singles } = useTools(parts);
  const { entries, omit, sequence } = useShortcuts(menu);
  const { left, chooseLeft, options, plans, assign } = useDestinations(singles);
  const text = useMessageText();
  const { t } = useMessages(messages);
  const phone = useNarrowViewport();
  const icons = useIcons();
  const resetDevice = useReset();
  const branches = useBranches();
  const filers = entries.filter((p) => p.part === explorer);
  const [personal, set] = usePreference(PersonalSettings);
  const action = useAction();
  function save(patch: Personal) {
    void action.run((ctx) => set({ ...personal, ...patch }, ctx));
  }
  function reset() {
    void action.run(async (ctx) => {
      await set({}, ctx);
      resetDevice();
    });
  }
  function sort(order: string[]) {
    save({ activityBar: { ...personal.activityBar, order } });
  }
  function hide(hidden: string[]) {
    save({ activityBar: { ...personal.activityBar, hidden } });
  }
  function icon(part: string, value: string) {
    const next = { ...personal.icons };
    if (value === "native" || isGlyph(value)) next[part] = value;
    else delete next[part];
    save({ icons: next });
  }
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
  return (
    <div data-studio-layout="" aria-busy={action.pending} inert={action.pending}>
      <ErrorLine text={action.error} />
      <RowList>
        <PickRow
          label={t("lower")}
          data={{ "data-studio-picker": "filer" }}
          value={left}
          options={[
            { value: "", label: t("off") },
            ...filers.map((p) => ({ value: p.part, label: text(p.title) })),
          ]}
          onPick={(value) => save({ layout: chooseLeft(value) })}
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
                    placeholder={t(edge === "floating" ? "addDialog" : "addTabPlaceholder")}
                    options={available.map((p) => {
                      const other = zones.find((z) => z !== edge && plans[z].targets.includes(p));
                      return {
                        value: p.part,
                        label: other ? t("assignedView", text(p.title), edgeName(other)) : text(p.title),
                      };
                    })}
                    onPick={
                      available.length ? (part) => save({ layout: assign(edge, part, true) }) : undefined
                    }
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
                          aria-label={t(edge === "floating" ? "removeDialog" : "removeTab", text(p.title))}
                          onClick={() => save({ layout: assign(edge, p.part, false) })}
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
              <IconButton aria-label={t("moveUpNamed", name)} disabled={!i} onClick={() => move(i, -1)}>
                <ArrowUpwardIcon />
              </IconButton>
              <IconButton
                aria-label={t("moveDownNamed", name)}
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
          onChange={(showBranches) => save({ sessions: { showBranches } })}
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
              onPick={(value) => icon(p.part, value)}
              options={[
                {
                  value: "",
                  label: icons.defaults?.[p.part]
                    ? t("defaultIcon", t(icons.defaults[p.part]!))
                    : t("auto"),
                },
                { value: "native", label: t("nativeIcon") },
                ...iconNames.map((value) => ({ value, label: t(value) })),
              ]}
            />
          ))}
        </RowList>
      </Disclosure>
      <RowList>
        <ActionRow label={t("reset")} data={{ "data-studio-reset": "" }} onChoose={reset} />
      </RowList>
    </div>
  );
}
