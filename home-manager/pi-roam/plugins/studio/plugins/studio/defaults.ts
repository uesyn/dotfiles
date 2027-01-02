import {
  arr,
  bool,
  int,
  map,
  obj,
  oneOf,
  opt,
  str,
  type Schema,
  type Optional,
  type Static,
  viewer,
} from "@earendil-works/pi-roam/v1";
import { studio } from "./plugin.ts";
import { messages } from "./messages.ts";

export const iconNames = [
  "folder",
  "branch",
  "chat",
  "columns",
  "inbox",
  "forum",
  "notifications",
  "search",
  "apps",
  "terminal",
  "code",
  "difference",
  "merge",
  "policy",
  "edit-square",
  "account-tree",
  "history",
  "smart-toy",
  "group",
  "lan",
  "task-alt",
  "view-agenda",
  "bolt",
  "calendar-month",
  "schedule",
  "plug-connect",
  "build",
  "neurology",
  "compress",
  "menu-book",
  "description",
  "draw",
  "image",
  "public",
  "mic",
  "palette",
  "sports-esports",
  "computer",
  "layers",
  "key",
  "lock",
  "monitoring",
  "speed",
  "payments",
  "memory",
  "steps",
] as const;

const views = arr(str({ min: 1 }));
const layout = {
  center: opt(views),
  right: opt(views),
  below: opt(views),
  bottom: opt(views),
  floating: opt(views),
};
export const fields = {
  sidebar: obj({
    width: opt(int({ min: 192, max: 520 })),
    collapsed: opt(bool()),
  }),
  sessions: obj({ showBranches: opt(bool()) }),
  layout: obj(layout),
  activityBar: obj({ order: opt(views), hidden: opt(views) }),
  icons: map(oneOf(...iconNames)),
};
function optionalFields<T extends Record<string, Schema>>(group: T) {
  return obj(
    Object.fromEntries(Object.entries(group).map(([key, schema]) => [key, opt(schema)])) as {
      [K in keyof T]: Optional<T[K]>;
    },
  );
}
export const Preferences = optionalFields(fields);
export type Preferences = Static<typeof Preferences>;
// A move can touch multiple zones. Save all overrides together, without
// materializing inherited defaults or device-specific dimensions.
const personal = optionalFields({
  layout: fields.layout,
  activityBar: fields.activityBar,
  sessions: fields.sessions,
  icons: map(oneOf("native", ...iconNames)),
});
export type Personal = Static<typeof personal>;
// Both persisted schemas used to include the sidebar Explorer. Preserve unrelated overrides.
export function migratePreferences(old: unknown): Preferences {
  const next = structuredClone(old) as Preferences & {
    layout?: { filer?: unknown };
    sidebar?: { lowerHeight?: unknown };
  };
  delete next.layout?.filer;
  delete next.sidebar?.lowerHeight;
  return next;
}
export const PersonalSettings = studio.preference<Personal>("preferences", {
  version: 2,
  migrate: migratePreferences,
  schema: personal,
  default: {},
});
export const Defaults = studio.thing("defaults", {
  version: 2,
  seed: { name: "Studio defaults", input: {} },
  input: obj({}),
  state: { preferences: Preferences },
  methods: {},
  ticks: { read: { label: messages.message("readDefaults"), gives: ["preferences"], atLeast: viewer } },
});
