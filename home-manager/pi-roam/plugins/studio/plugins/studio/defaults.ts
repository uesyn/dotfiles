import {
  admin,
  method,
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
  whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages, studio } from "./plugin.ts";

const views = arr(str({ min: 1 }));
const layout = {
  filer: opt(nullable(str())),
  center: opt(views),
  right: opt(views),
  below: opt(views),
  bottom: opt(views),
};
const v1Fields = {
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
export const DefaultsV1 = studio.thing("defaults", {
  version: 1,
  seed: { name: "Studio defaults", input: {} },
  input: obj({}),
  state: { preferences: optionalFields(v1Fields) },
  methods: {},
  ticks: { read: { label: messages.message("readDefaults"), gives: ["preferences"], atLeast: viewer } },
});

// Preserve v2 fields and RPCs for stored settings and older clients only.
// Studio no longer dispatches either action from persisted strings.
const actionId = nullable(str({ max: 512 }));
export const methodFields = { createAction: actionId, deleteAction: actionId };
export const Methods = obj(methodFields);
export const MethodChange = obj({ createAction: opt(actionId), deleteAction: opt(actionId) });
const v2Fields = {
  ...v1Fields,
  sessions: obj({ showBranches: opt(bool()), createAction: opt(actionId), deleteAction: opt(actionId) }),
};
export const fields = { ...v2Fields, layout: obj({ ...layout, floating: opt(views) }) };
export const Preferences = optionalFields(fields);
export type Preferences = Static<typeof Preferences>;
export const DefaultsV2 = DefaultsV1.evolve(
  (e) =>
    e
      .state("preferences", optionalFields(v2Fields))
      .addState("hasProjectDefaults", whileFollowed(bool()))
      .changeTick("read", { gives: ["preferences", "hasProjectDefaults"] })
      .addMembers({ methods: { setMethods: method(MethodChange) } })
      .addTick("edit", { label: messages.message("editMethods"), gives: ["read", "setMethods"] }),
  { atLeast: { edit: admin }, for: { edit: "people" }, placeAtLeast: admin },
);

export const Defaults = DefaultsV2.evolve((e) => e.state("preferences", Preferences));

export const ProjectDefaults = studio.thing("project-defaults", {
  version: 1,
  placeAtLeast: admin,
  appliesOnlyBelow: true,
  input: MethodChange,
  state: { settings: Methods },
  methods: { setMethods: method(MethodChange) },
  ticks: {
    read: { label: messages.message("readMethods"), gives: ["settings"], atLeast: viewer },
    edit: {
      label: messages.message("editMethods"),
      gives: ["read", "setMethods"],
      atLeast: admin,
      for: "people",
    },
  },
  override: true,
  make: { atLeast: admin, for: "people" },
});
