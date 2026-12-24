import {
  type Static,
  type Ctx,
  type PiRoamPrincipal,
  callerKeyOf,
  defineFacet,
  forbidden,
  invalid,
  obj,
  str,
  ThingsList,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Configuration, Connection, ReadKind } from "./contract.ts";
import { github } from "./plugin.ts";
import { type QueryInput, checkAccess, readGithub } from "./github.ts";

import { Disabled } from "./features.ts";
const Switches = github.thingValue(Connection, "switches", {
  version: 1,
  schema: Disabled,
  empty: ["job_logs"] as Static<typeof Disabled>,
});
const empty = {
  configuration: { origin: "", repositories: "" },
  token: "",
  bound: "",
};
const Saved = github.thingValue(Connection, "saved", {
  version: 1,
  schema: obj({ configuration: Configuration, token: str(), bound: str() }),
  empty,
});

export default defineFacet((host) => {
  thingServer(host, ReadKind, { implement: () => ({}) });
  thingServer(host, Connection, {
    values: [Saved, Switches],
    implement: ({ thing, workspace, caller, self }) => {
      const switches = Switches.at(self, thing);
      const saved = Saved.at(self, thing);
      const secrets = self.get(Secrets, {});
      const owner = self.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
      function requireOwner() {
        if (caller.kind !== "person" || !owner.owner.value)
          throw forbidden("Only the Pi owner may configure GitHub");
      }
      async function fetchData(query: QueryInput, ctx: Ctx<PiRoamPrincipal>) {
        if (caller.kind !== "agent" || caller.session !== workspace)
          throw forbidden("GitHub requires the current session");
        // Pi Roam grants use across ancestors. Bind credentials to the Thing's
        // actual home so moving it still requires owner reconfiguration.
        const connections = await ctx.get(ThingsList, {
          workspace,
          kind: Connection.name,
          from: "",
        });
        const watched = await connections.list.watch(ctx);
        const row = watched.value.rows.find((r) => r.thing === thing);
        await watched.stop();
        const { bound, token, configuration } = saved.value.value;
        if (
          (!token && configuration.origin !== "https://github.com") ||
          !row ||
          row.hidden ||
          (row.from ?? workspace) !== bound
        )
          throw forbidden("GitHub connection unavailable in this workspace");
        const tool =
          "op" in query
            ? query.op
            : "action" in query
              ? query.action
              : query.kind;
        if (switches.value.value.includes(tool))
          throw forbidden("GitHub tool disabled for this connection: " + tool);
        async function request(credential?: string) {
          try {
            const result = await readGithub(
              query,
              credential === undefined
                ? undefined
                : { ...configuration, credential },
            );
            return JSON.stringify(result.data);
          } catch (error) {
            const message = error instanceof Error ? error.message : "";
            throw invalid(
              "args",
              /^GitHub HTTP \d{3}(?: \((?:not found or inaccessible|access denied or rate limited)\))?$/.test(
                message,
              ) ||
                message === "Repository not authorized" ||
                message === "GitHub PAT required" ||
                message.startsWith("GitHub log: ") ||
                message.startsWith("GitHub response exceeds")
                ? message
                : "GitHub request failed. Check repository access, token, TLS and server connectivity.",
            );
          }
        }
        if (!token) return request();
        return withSecret(
          secrets,
          { thing, token },
          (bytes) => request(new TextDecoder().decode(bytes)),
          ctx,
        );
      }
      // Validate against the current state in the same transaction, not a stale page snapshot.
      async function saveSettings(
        { origin }: { origin: string },
        ctx: Ctx<PiRoamPrincipal>,
      ) {
        requireOwner();
        return saved.update((current) => {
          if (current.token) {
            if (
              current.configuration.origin !== origin ||
              current.bound !== workspace
            )
              throw invalid(
                "args",
                "接続先またはWorkspaceを変更するには、新しいPATを入力するか、既存の接続を削除してください。",
              );
            return current;
          }
          if (origin !== "https://github.com")
            throw invalid(
              "args",
              "GitHub Enterprise Server にはPATが必要です。",
            );
          return {
            configuration: { origin, repositories: "" },
            token: "",
            bound: workspace,
          };
        }, ctx);
      }
      return {
        saveSettings,
        hasPat: () => self.derive([saved.value], ([s]) => Boolean(s.token)),
        configuration: () =>
          self.derive([saved.value], ([s]) => s.configuration),
        configure: async ({ configuration, credential }, ctx) => {
          requireOwner();
          if (!credential.trim()) return saveSettings(configuration, ctx);
          try {
            checkAccess({ ...configuration, credential });
          } catch {
            throw invalid("args", "Check HTTPS origin and token format");
          }
          const value = new TextEncoder().encode(credential);
          const token = await secrets
            .put({ thing, value }, ctx)
            .finally(() => value.fill(0));
          let old = "";
          await saved.update((s) => {
            old = s.token;
            return { token, configuration, bound: workspace };
          }, ctx);
          if (old) await secrets.remove({ thing, token: old }, ctx);
          return null;
        },
        disconnect: async (ctx) => {
          requireOwner();
          let old = "";
          await saved.update((s) => {
            old = s.token;
            return empty;
          }, ctx);
          if (old) await secrets.remove({ thing, token: old }, ctx);
          return null;
        },
        disabled: () => switches.value,
        switchTool: async ({ tool, on }, ctx) => {
          requireOwner();
          let next: typeof switches.value.value = [];
          await switches.update((old) => {
            next = old.filter((n) => n !== tool);
            if (!on) next.push(tool);
            return next;
          }, ctx);
          return next;
        },
        fetchExtra: fetchData,
        fetchRepo: fetchData,
        fetchActions: fetchData,
      };
    },
  });
});
