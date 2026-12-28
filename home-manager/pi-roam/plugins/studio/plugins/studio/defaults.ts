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
import { messages, studio } from "./plugin.ts";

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
  icons: map(oneOf("folder", "branch", "chat", "columns")),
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
export const Defaults = studio.thing("defaults", {
  version: 1,
  seed: { name: "Studio defaults", input: {} },
  input: obj({}),
  state: { preferences: Preferences },
  methods: {},
  ticks: { read: { label: messages.message("readDefaults"), gives: ["preferences"], atLeast: viewer } },
});
