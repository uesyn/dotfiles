import { bool, idOf, nullable, num, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  CallSplitIcon,
  ChatBubbleIcon,
  FolderIcon,
  ViewColumn2Icon,
  plugin,
  slotOf,
  useHost,
  useHeld,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { PersonalSettings, type Personal, Defaults, type Preferences } from "./defaults.ts";
import type { Side } from "./lower.tsx";

const Choices = createContext<Personal>({});
export function usePersonal() {
  return useContext(Choices);
}
export function useBranches() {
  const defaults = useDefaults();
  return usePersonal().sessions?.showBranches ?? defaults.sessions?.showBranches ?? true;
}
const Context = createContext<Preferences | undefined>({});
export function useDefaultsReady() {
  return useContext(Context) !== undefined;
}
export function useDefaults() {
  return useContext(Context) ?? {};
}

export function StudioDefaults({ pi, children }: { pi: WorkspaceId; children: ReactNode }) {
  // usePreference returns its default during loading. Don't open inherited
  // center tabs before we know the person's overrides.
  const current = useHeld(MyPreferences, { key: PersonalSettings.name }, ["current"]);
  const personal =
    current.kind === "ready"
      ? readPreferenceValue(PersonalSettings, current.held.data.current)
      : PersonalSettings.default;
  const listed = useThings(pi, { kind: Defaults, from: "here" });
  const row = listed.kind === "ready" ? listed.rows[0] : undefined;
  const held = useThing(Defaults, pi, row && idOf(Defaults, row), ["preferences"]);
  // A broken store can leave its consumers loading indefinitely. Give layout defaults
  // a head start, then show the shell. Session actions are independent of the store.
  const loading =
    current.kind === "loading" || listed.kind === "loading" || (!!row && held.kind === "loading");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [loading]);
  const saved = held.kind === "ready" ? held.held.data.preferences : undefined;
  if (loading && !slow) return null;
  return (
    <Choices.Provider value={personal}>
      <Context.Provider value={current.kind === "ready" ? saved : undefined}>{children}</Context.Provider>
    </Choices.Provider>
  );
}

// Only device geometry stays local.
const web = plugin("uesyn.studio");
function size(name: string) {
  return web.pageSlot<number | null>(name, {
    initial: null,
    stored: { version: 1, schema: nullable(num()) },
  });
}
export const slots = {
  width: size("width"),
  collapsed: web.pageSlot<boolean | null>("collapsed", {
    initial: null,
    stored: { version: 1, schema: nullable(bool()) },
  }),
  lowerHeight: size("lower-height"),
};
export function useReset() {
  const host = useHost();
  return () => {
    slotOf(host, slots.width).remove();
    slotOf(host, slots.collapsed).remove();
    slotOf(host, slots.lowerHeight).remove();
  };
}
export const glyphs = {
  folder: FolderIcon,
  branch: CallSplitIcon,
  chat: ChatBubbleIcon,
  columns: ViewColumn2Icon,
};
export function useIcons() {
  const { icons } = useDefaults();
  const local = usePersonal().icons;
  function choice(part: string) {
    return local?.[part] ?? "";
  }
  function decorate(p: Side): Side {
    const custom = choice(p.part) || icons?.[p.part];
    if (custom === "native") return p;
    const icon = Object.entries(glyphs).find(([key]) => key === custom)?.[1] ?? p.icon;
    return icon === p.icon ? p : { ...p, icon };
  }
  return { choice, decorate, defaults: icons };
}
