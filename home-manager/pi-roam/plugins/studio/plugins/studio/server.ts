import { defineFacet, method } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Preferences as PersonPreferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { PersonalSettings, Defaults, fields, Preferences } from "./defaults.ts";
import { studio } from "./plugin.ts";

const saved = studio.document("preferences", {
  version: 2,
  // Version 2 only widens the icon choices. Chord validates the migrated value.
  migrate: (old) => old as Preferences,
  schema: Preferences,
  persist: true,
  checkpointWhen: () => true,
  initial: () => ({}),
});
const store = studio.local("defaults-store", {
  version: 1,
  params: {},
  members: { preferences: Preferences, update: method(Preferences) },
});
export default defineFacet((host, self) => {
  self.contribute(PersonPreferences, [PersonalSettings]);
  host.serve(store, (_, self) => {
    const preferences = self.document(saved);
    return {
      preferences,
      update: async (patch, ctx) => {
        await preferences.change((draft) => {
          Object.assign(draft, patch);
        }, ctx);
        return null;
      },
    };
  });
  thingServer(host, Defaults, {
    implement: ({ self }) => ({ preferences: () => self.get(store, {}).preferences }),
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
