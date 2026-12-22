import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ExtensionAPI,
  type ExtensionContext,
  type GrepToolInput,
} from "@earendil-works/pi-coding-agent";
import { SupervisorClient, type SandboxClientApi } from "./client.ts";
import type { SupervisorStatus } from "./rpc.ts";
import {
  createRemoteBashOps,
  createRemoteEditOps,
  createRemoteFindOps,
  createRemoteLsOps,
  createRemoteReadOps,
  createRemoteWriteOps,
  executeRemoteGrep,
} from "./tools.ts";

export type InstallGondolinSandboxOptions = {
  client?: SandboxClientApi;
  configPath?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
};

function formatStatus(status: SupervisorStatus | null): string {
  if (!status || !status.vm) {
    const lines = ["Gondolin VM: stopped. The first tool call auto-starts it."];
    if (status?.lastError) lines.push(`Last error: ${status.lastError}`);
    return lines.join("\n");
  }
  const vm = status.vm;
  const lines = [
    `Gondolin VM: ${vm.id} (running since ${new Date(vm.startedAt).toISOString()})`,
    `Mounts: ${vm.mounts.join(", ")}`,
    `Network: ${vm.network.enabled ? `enabled, allowed hosts: ${vm.network.allowedHosts.join(", ") || "(none)"}` : "disabled"}${vm.network.sshEgress ? ", ssh egress" : ""}`,
    `Shell: ${vm.shellPath}`,
    `Supervisor: pid ${status.supervisorPid}, clients ${status.clients}, active execs ${status.activeExecs}`,
  ];
  if (vm.sshAccess) lines.push(`SSH access: ${vm.sshAccess.command}`);
  if (vm.ingress) lines.push(`Ingress: ${vm.ingress.url}`);
  if (status.lastError) lines.push(`Last error: ${status.lastError}`);
  return lines.join("\n");
}

function updateStatusLine(ctx: Pick<ExtensionContext, "hasUI" | "ui">, status: SupervisorStatus | null): void {
  if (!ctx.hasUI) return;
  if (status?.vm) {
    ctx.ui.setStatus("gondolin", ctx.ui.theme.fg("accent", `Gondolin: ${status.vm.id.slice(0, 8)}`));
  } else if (status?.lastError) {
    ctx.ui.setStatus("gondolin", ctx.ui.theme.fg("error", "Gondolin: ERROR"));
  } else {
    ctx.ui.setStatus("gondolin", ctx.ui.theme.fg("muted", "Gondolin: stopped"));
  }
}

export function installGondolinSandbox(pi: ExtensionAPI, options: InstallGondolinSandboxOptions = {}): void {
  const client = options.client ?? new SupervisorClient({
    configPath: options.configPath,
    homeDir: options.homeDir,
    env: options.env,
  });
  const initialCwd = process.cwd();

  const ensure = async (ctx: Pick<ExtensionContext, "cwd" | "hasUI" | "ui">): Promise<SupervisorStatus> => {
    const cwd = ctx.cwd || initialCwd;
    const status = await client.ensure(cwd);
    updateStatusLine(ctx, status);
    return status;
  };

  pi.registerTool({
    ...createReadToolDefinition(initialCwd),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createReadToolDefinition(ctx.cwd || initialCwd, { operations: createRemoteReadOps(client) });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createWriteToolDefinition(initialCwd),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createWriteToolDefinition(ctx.cwd || initialCwd, { operations: createRemoteWriteOps(client) });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createEditToolDefinition(initialCwd),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createEditToolDefinition(ctx.cwd || initialCwd, { operations: createRemoteEditOps(client) });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createBashToolDefinition(initialCwd, { exposeSessionEnvironment: false }),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createBashToolDefinition(ctx.cwd || initialCwd, {
        operations: createRemoteBashOps(client),
        exposeSessionEnvironment: false,
      });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createLsToolDefinition(initialCwd),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createLsToolDefinition(ctx.cwd || initialCwd, { operations: createRemoteLsOps(client) });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createFindToolDefinition(initialCwd),
    async execute(id, params, signal, onUpdate, ctx) {
      await ensure(ctx);
      const tool = createFindToolDefinition(ctx.cwd || initialCwd, { operations: createRemoteFindOps(client) });
      return tool.execute(id, params, signal, onUpdate, ctx);
    },
  });

  pi.registerTool({
    ...createGrepToolDefinition(initialCwd),
    async execute(_id, params, signal, _onUpdate, ctx) {
      await ensure(ctx);
      return executeRemoteGrep(client, ctx.cwd || initialCwd, params as GrepToolInput, signal);
    },
  });

  pi.on("user_bash", async (event, ctx) => {
    const cwd = event.cwd || ctx.cwd || initialCwd;
    const status = await client.ensure(cwd);
    updateStatusLine(ctx, status);
    return { operations: createRemoteBashOps(client) };
  });

  pi.registerCommand("sandbox", {
    description: "Inspect or control the shared Gondolin VM (status|start|stop|restart [--force])",
    async handler(args, ctx) {
      const parts = args.trim().split(/\s+/).filter((part) => part.length > 0);
      const action = parts[0] ?? "status";
      const force = parts.includes("--force");
      if (action === "status") {
        const status = await client.status();
        updateStatusLine(ctx, status);
        ctx.ui.notify(formatStatus(status), status?.vm ? "info" : status?.lastError ? "error" : "warning");
        return;
      }
      if (action === "start") {
        try {
          const status = await ensure(ctx);
          ctx.ui.notify(formatStatus(status), "info");
        } catch (error) {
          ctx.ui.notify(`Gondolin: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
        return;
      }
      if (action === "stop" || action === "restart") {
        if (!ctx.isIdle() || ctx.hasPendingMessages()) {
          ctx.ui.notify("Wait until Pi is idle before stopping the shared Gondolin VM.", "warning");
          return;
        }
        try {
          if (action === "stop") {
            await client.stop(force);
            updateStatusLine(ctx, null);
            ctx.ui.notify("Gondolin VM: stopped. The first tool call auto-starts it.", "info");
          } else {
            const status = await client.restart(ctx.cwd || initialCwd, force);
            updateStatusLine(ctx, status);
            ctx.ui.notify(formatStatus(status), "info");
          }
        } catch (error) {
          ctx.ui.notify(`Gondolin: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
        return;
      }
      ctx.ui.notify("Usage: /sandbox [status|start|stop|restart] [--force]", "warning");
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    try {
      const status = await client.status();
      updateStatusLine(ctx, status);
    } catch {
      updateStatusLine(ctx, null);
    }
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    await client.disconnect();
    if (ctx.hasUI) ctx.ui.setStatus("gondolin", undefined);
  });
}

export default function gondolinSandbox(pi: ExtensionAPI): void {
  installGondolinSandbox(pi);
}
