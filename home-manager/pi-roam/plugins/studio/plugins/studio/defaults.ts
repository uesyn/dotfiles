import {
  arr,
  bool,
  int,
  map,
  nullable,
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
  filer: opt(nullable(str())),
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
    lowerHeight: opt(int({ min: 20, max: 80 })),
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
export const PersonalSettings = studio.preference<Personal>("preferences", {
  version: 1,
  schema: personal,
  default: {},
});
export const Defaults = studio.thing("defaults", {
  version: 1,
  seed: { name: "Studio defaults", input: {} },
  input: obj({}),
  state: { preferences: Preferences },
  methods: {},
  ticks: { read: { label: messages.message("readDefaults"), gives: ["preferences"], atLeast: viewer } },
});
