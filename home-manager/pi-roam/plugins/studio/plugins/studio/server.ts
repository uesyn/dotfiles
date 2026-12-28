import {
  defineFacet,
  method,
  ThingsList,
  WorkspaceId,
  whileFollowed,
  bool,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Defaults, fields, Preferences, Methods, MethodChange, ProjectDefaults } from "./defaults.ts";
import { studio } from "./plugin.ts";

const saved = studio.document("preferences", {
  version: 3,
  schema: Preferences,
  persist: true,
  checkpointWhen: () => true,
  initial: () => ({}),
  migrate(old, from) {
    if (from !== 1 && from !== 2) throw new Error(`Unknown Studio preferences version: ${from}`);
    // Both upgrades add only optional fields. Chord validates the migrated document.
    return old as Preferences;
  },
});
const store = studio.local("defaults-store", {
  version: 3,
  params: {},
  members: { preferences: Preferences, update: method(Preferences), setMethods: method(MethodChange) },
});
const empty = { createAction: null, deleteAction: null };
const choices = studio.thingValue(ProjectDefaults, "project-methods", {
  version: 1,
  schema: Methods,
  empty,
});
// A remote thing's self.get would see the caller's filtered list. Read as the
// server in a local object; return only whether inheriting is safe.
const projectPresence = studio.local("project-presence", {
  version: 1,
  params: { workspace: WorkspaceId },
  members: { exists: whileFollowed(bool()) },
});
function withoutFloating({ layout, ...rest }: Preferences) {
  if (!layout) return rest;
  const { floating: _, ...previous } = layout;
  return { ...rest, layout: previous };
}
export default defineFacet((host) => {
  host.serve(projectPresence, ({ workspace }, self) => ({
    exists: self.derive(
      [self.get(ThingsList, { workspace, kind: ProjectDefaults.name, from: "here" }).list],
      ([list]) => list.rows.length > 0,
    ),
  }));
  thingServer(host, ProjectDefaults, {
    values: [choices],
    making: async ({ thing, input }, ctx) => {
      await choices.start(thing, { ...empty, ...input }, ctx);
    },
    implement: ({ thing, self }) => {
      const value = choices.at(self, thing);
      return {
        settings: () => value.value,
        setMethods: (patch, ctx) => value.update((current) => Object.assign(current, patch), ctx),
      };
    },
  });
  host.serve(store, (_, self) => {
    const preferences = self.document(saved);
    return {
      preferences,
      setMethods: async (patch, ctx) => {
        await preferences.change((draft) => {
          draft.sessions = { ...draft.sessions, ...patch };
        }, ctx);
        return null;
      },
      update: async (patch, ctx) => {
        await preferences.change((draft) => {
          Object.assign(draft, patch);
        }, ctx);
        return null;
      },
    };
  });
  thingServer(host, Defaults, {
    accepts: {
      2: { state: { preferences: withoutFloating } },
      1: {
        state: {
          preferences: (value) => {
            const { sessions, ...rest } = withoutFloating(value);
            return sessions
              ? {
                  ...rest,
                  sessions:
                    sessions.showBranches === undefined ? {} : { showBranches: sessions.showBranches },
                }
              : rest;
          },
        },
      },
    },
    implement: ({ self, workspace }) => ({
      // The page's list omits things hidden by ACLs. Only expose existence, not
      // their IDs or settings, so a denied read never means "inherit".
      hasProjectDefaults: () => self.get(projectPresence, { workspace }).exists,
      preferences: () => self.get(store, {}).preferences,
      setMethods: async (patch, ctx) => (await ctx.get(store, {})).setMethods(patch, ctx),
    }),
    policy: {
      value: {
        fields,
        convert: async (_, inputs) =>
          Object.fromEntries(
            Object.entries(inputs).map(([key, input]) => [
              key,
              input.kind === "invalid"
                ? { kind: "leftOut", why: input.why }
                : { kind: "converted", value: input.value },
            ]),
          ),
        read: async (_, ctx) => (await ctx.get(store, {})).preferences.value,
        apply: async (_, patch, ctx) => {
          await (await ctx.get(store, {})).update(patch, ctx);
          return Object.fromEntries(Object.keys(patch).map((key) => [key, { kind: "written" }]));
        },
      },
    },
  });
});
