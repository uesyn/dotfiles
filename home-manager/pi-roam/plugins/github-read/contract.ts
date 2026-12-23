import {
  admin,
  bool,
  nul,
  type IdOf,
  int,
  method,
  obj,
  oneOf,
  opt,
  str,
  viewer,
} from "@earendil-works/pi-roam/v1";
import { Disabled, Toggle, ExtraQuery } from "./features.ts";
import { github } from "./plugin.ts";

// Namespace only. No per-session object, credentials or stored state required.
export const ReadKind = github.thing("read", {
  version: 1,
  input: obj({}),
  state: {},
  methods: {},
  ticks: {},
});

export const messages = github.messages({
  en: {
    title: "GitHub connection",
    read: "View connection",
    use: "Read authorized repositories",
    edit: "Configure connection",
  },
});
export const Query = obj({
  kind: oneOf("repository", "issue", "issues", "pull", "pulls"),
  owner: str({ min: 1, max: 39 }),
  repo: str({ min: 1, max: 100 }),
  number: opt(int({ min: 1 })),
  state: opt(oneOf("open", "closed", "all")),
  page: opt(int({ min: 1 })),
  limit: opt(int({ min: 1, max: 30 })),
});
export const Configuration = obj({
  origin: str({ max: 300 }),
  repositories: str({ max: 16000 }),
});
const ConnectionV1 = github.thing("connection", {
  version: 1,
  make: { atLeast: admin, for: "people" },
  state: { configuration: Configuration },
  methods: {
    configure: method(
      obj({
        configuration: Configuration,
        credential: str({ min: 1, max: 4096 }),
      }),
    ),
    disconnect: method(),
    fetchRepo: method(Query, str()),
  },
  ticks: {
    read: {
      label: messages.message("read"),
      gives: ["configuration"],
      atLeast: viewer,
      for: "people",
    },
    edit: {
      label: messages.message("edit"),
      gives: ["read", "configure", "disconnect"],
      for: "people",
    },
    use: {
      label: messages.message("use"),
      gives: ["fetchRepo"],
      for: "agents",
      atLeast: viewer,
    },
  },
});
export const actionFilters = {
  workflowId: opt(int({ min: 1 })),
  branch: opt(str({ min: 1, max: 255 })),
  event: opt(str({ min: 1, max: 80, pattern: "^[a-z_]+$" })),
  status: opt(
    oneOf(
      "queued",
      "in_progress",
      "completed",
      "waiting",
      "pending",
      "requested",
      "action_required",
      "cancelled",
      "failure",
      "neutral",
      "skipped",
      "stale",
      "success",
      "timed_out",
    ),
  ),
  headSha: opt(str({ pattern: "^[a-fA-F0-9]{40}$" })),
};
export const pagination = {
  page: opt(int({ min: 1 })),
  limit: opt(int({ min: 1, max: 30 })),
};
export const ActionQuery = obj({
  action: oneOf("workflows", "runs", "run", "jobs", "job"),
  owner: str({ min: 1, max: 39 }),
  repo: str({ min: 1, max: 100 }),
  runId: opt(int({ min: 1 })),
  jobId: opt(int({ min: 1 })),
  ...pagination,
  ...actionFilters,
});
const ConnectionV2 = ConnectionV1.evolve((e) =>
  e
    .addMethod("fetchActions", ActionQuery, str())
    .changeTick("use", { gives: ["fetchRepo", "fetchActions"] }),
);
const ConnectionV3 = ConnectionV2.evolve((e) =>
  e
    .addMethod("fetchExtra", ExtraQuery, str())
    .addState("disabled", Disabled)
    .addMethod("switchTool", Toggle, Disabled)
    .changeTick("read", { gives: ["configuration", "disabled"] })
    .changeTick("edit", {
      gives: ["read", "configure", "disconnect", "switchTool"],
    })
    .changeTick("use", { gives: ["fetchRepo", "fetchActions", "fetchExtra"] }),
);
export const Connection = ConnectionV3.evolve((e) =>
  e
    .addState("hasPat", bool())
    .addMethod(
      "saveSettings",
      obj({ origin: str({ min: 1, max: 300 }) }),
      nul(),
    )
    .changeTick("read", { gives: ["configuration", "disabled", "hasPat"] })
    .changeTick("edit", {
      gives: ["read", "configure", "disconnect", "switchTool", "saveSettings"],
    }),
);
export const ConnectionId = str<IdOf<typeof Connection>>();
