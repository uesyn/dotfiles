import { defineFacet, keyed, method, obj, str, type IdOf } from "@earendil-works/pi-roam/v1";
import { thingServer, type Applied } from "@earendil-works/pi-roam/v1/server";
import { dock } from "./plugin.ts";
import { Config, DockSettings, fields, initial, Patch } from "./settings.ts";

const id = str<IdOf<typeof DockSettings>>();
const documents = dock.document("preferences", {
  version: 1,
  schema: Config,
  keyed: true,
  persist: true,
  initial: () => initial,
  checkpointWhen: () => true,
});
const Store = dock.local("settings-store", {
  version: 1,
  params: {},
  members: {
    configs: keyed(Config),
    change: method(obj({ id, patch: Patch })),
    remove: method(obj({ id })),
  },
});
export default defineFacet((host) => {
  host.serve(Store, (_, self) => {
    const configs = self.document(documents);
    return {
      configs,
      change: ({ id, patch }, ctx) =>
        self.tx(async (tx) => {
          const draft = await tx.draft(configs, id);
          tx.check(() => ctx.abortSignal?.throwIfAborted());
          Object.assign(draft, patch);
          return null;
        }, ctx),
      remove: async ({ id }, ctx) => {
        await configs.retire(id, ctx);
        return null;
      },
    };
  });
  thingServer(host, DockSettings, {
    implement: ({ thing: id, self }) => {
      const store = self.get(Store, {});
      const config = store.configs.at(id);
      return { config: () => config, change: (patch, ctx) => store.change({ id, patch }, ctx) };
    },
    making: async ({ thing: id, input }, ctx) => {
      await (await ctx.get(Store, {})).change({ id, patch: input }, ctx);
    },
    deleted: async (id, ctx) => {
      await (await ctx.get(Store, {})).remove({ id }, ctx);
    },
    policy: {
      value: {
        fields,
        read: async (id, ctx) => (await (await ctx.get(Store, {})).configs.get(id, ctx)) ?? initial,
        apply: async (id, patch, ctx) => {
          await (await ctx.get(Store, {})).change({ id, patch }, ctx);
          const written: Applied = { kind: "written" };
          return Object.fromEntries(Object.keys(patch).map((key) => [key, written]));
        },
      },
    },
  });
});
