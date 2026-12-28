import { arr, bool, idOf, nullable, num, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  type PageSlot,
  type SlotValue,
  CallSplitIcon,
  ChatBubbleIcon,
  FolderIcon,
  ViewColumn2Icon,
  plugin,
  slotOf,
  useHost,
  usePageSlot,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Defaults, type Preferences } from "./defaults.ts";
import type { Side } from "./lower.tsx";

const Context = createContext<Preferences | undefined>({});
export function useDefaultsReady() {
  return useContext(Context) !== undefined;
}
export function useDefaults() {
  return useContext(Context) ?? {};
}

export function StudioDefaults({ pi, children }: { pi: WorkspaceId; children: ReactNode }) {
  const listed = useThings(pi, { kind: Defaults, from: "here" });
  const row = listed.kind === "ready" ? listed.rows[0] : undefined;
  const held = useThing(Defaults, pi, row && idOf(Defaults, row), ["preferences"]);
  // A broken store can leave its consumers loading indefinitely. Give layout defaults
  // a head start, then show the shell. Session actions are independent of the store.
  const loading = listed.kind === "loading" || (!!row && held.kind === "loading");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [loading]);
  if (loading && !slow) return null;
  return (
    <Context.Provider value={held.kind === "ready" ? held.held.data.preferences : undefined}>
      {children}
    </Context.Provider>
  );
}

// Preserve the existing v1 keys and values. null means no personal choice,
// distinct from an explicit false, empty array or Off (empty string).
const web = plugin("local.studio");
const resets: Array<(host: ReturnType<typeof useHost>) => void> = [];
function preference<T extends SlotValue>(slot: PageSlot<T>) {
  resets.push((host) => slotOf(host, slot).remove());
  return slot;
}
function toggle(name: string) {
  return preference(
    web.pageSlot<boolean | null>(name, {
      initial: null,
      stored: { version: 1, schema: nullable(bool()) },
    }),
  );
}
function size(name: string) {
  return preference(
    web.pageSlot<number | null>(name, {
      initial: null,
      stored: { version: 1, schema: nullable(num()) },
    }),
  );
}
function list(name: string) {
  return preference(
    web.pageSlot<string[] | null>(name, {
      initial: null,
      stored: { version: 1, schema: nullable(arr(str())) },
    }),
  );
}
function panel(name: string) {
  return preference(
    web.pageSlot<string[] | null>(name, {
      initial: null,
      stored: {
        version: 1,
        parse(value) {
          if (typeof value === "string") return value ? [value] : [];
          return Array.isArray(value) && value.every((v) => typeof v === "string")
            ? [...new Set<string>(value)]
            : undefined;
        },
      },
    }),
  );
}
export const slots = {
  width: size("width"),
  collapsed: toggle("collapsed"),
  lowerHeight: size("lower-height"),
  showBranches: toggle("branch-labels"),
  filer: preference(
    web.pageSlot<string | null>("lower-view", {
      initial: null,
      stored: { version: 1, schema: nullable(str()) },
    }),
  ),
  center: panel("center-view"),
  right: panel("right-view"),
  below: panel("right-lower"),
  floating: panel("floating-view"),
  bottom: panel("bottom-view"),
  hidden: list("hidden-tools"),
  order: list("tool-order"),
  icons: list("tool-icons"),
};
export function useReset() {
  const host = useHost();
  return () => {
    for (const reset of resets) reset(host);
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
  const [local, save] = usePageSlot(slots.icons);
  function choice(part: string) {
    return local?.find((x) => x.startsWith(part + ":"))?.slice(part.length + 1) ?? "";
  }
  function set(part: string, value: string) {
    save((old) => {
      const remaining = (old ?? []).filter((x) => !x.startsWith(part + ":"));
      if (value) remaining.push(part + ":" + value);
      return remaining.length ? remaining : null;
    });
  }
  function decorate(p: Side): Side {
    const custom = choice(p.part) || icons?.[p.part];
    if (custom === "native") return p;
    const icon = Object.entries(glyphs).find(([key]) => key === custom)?.[1] ?? p.icon;
    return icon === p.icon ? p : { ...p, icon };
  }
  return { choice, set, decorate, defaults: icons };
}
