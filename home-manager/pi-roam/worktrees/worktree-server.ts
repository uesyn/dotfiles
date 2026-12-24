import {
	allow,
	callerKeyOf,
	type Context,
	constant,
	deny,
	type FacetHost,
	type FolderPath,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import { inspect, prepare } from "./worktree-git.ts";
import { messages } from "./messages.ts";
import { Worktrees, WorktreeCleanup } from "./worktrees.ts";

import { runner } from "./worktree-runner.ts";
import { AgentStore } from "./store.ts";
import { markCheckout } from "./worktree-clean.ts";

export function serveWorktrees(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		WorktreeCleanup,
		(_params, principal, _admission, self) => {
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const store = self.get(AgentStore, {});
			return {
				pending: self.derive([store.cleanupPending], ([rows]) =>
					rows.filter((row) => row.person === person).map(({ person: _, ...prompt }) => prompt),
				),
				decide: (args, ctx) => store.cleanupDecide({ ...args, person }, ctx),
			};
		},
		{
			admit: (_, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("Only people can approve removal")),
		},
	);
	host.serve(
		Worktrees,
		({ workspace, machine }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const store = self.get(AgentStore, {});
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			async function open(folder: FolderPath, ctx: Context) {
				const at = await reachMachine(things, keep.value, workspace, machine, ctx);
				if (!at) throw invalid("args", "Machine unavailable");
				const source = await placedFolder(at.env, folder, ctx);
				if (!source.ok) throw invalid("args", source.error.message);
				return { at, git: runner(at, source.value, ctx) };
			}
			return {
				async branch({ folder }, ctx) {
					const { git } = await open(folder, ctx);
					try {
						return await git("symbolic-ref", "--quiet", "--short", "HEAD");
					} catch {
						return "";
					}
				},
				async inspect({ folder }, ctx) {
					const { git } = await open(folder, ctx);
					try {
						return await inspect(git);
					} catch {
						throw invalid("args", "No Git repository with a commit here");
					}
				},
				async prepare({ folder, plan }, ctx) {
					const { at, git } = await open(folder, ctx);
					try {
						const { root, prefix } = await prepare(git, plan);
						const target = await placedFolder(at.env, `${root}/${prefix}`, ctx);
						if (!target.ok) throw Error(`Folder missing in ${root}. Check the worktree before retrying.`);
						const check = runner(at, target.value, ctx);
						if (
							(await check("rev-parse", "--show-toplevel")) !== root ||
							(await check("symbolic-ref", "HEAD")) !== `refs/heads/${plan.branch}`
						)
							throw Error("Unexpected worktree location or branch");
						if (plan.mode !== "share" && caller.kind === "person") {
							const token = crypto.randomUUID();
							await markCheckout(check, token);
							const here = await things.answerOf(
								{ workspace, thing: workspace, callerKey: callerKeyOf({ kind: "server" }) },
								ctx,
							);
							await store.trackWorktree(
								{
									workspace,
									parent: here?.above?.[0] ?? workspace,
									machine,
									folder: target.value,
									root,
									branch: plan.branch,
									token,
									person: caller.person,
								},
								ctx,
							);
						}
						return target.value;
					} catch (error) {
						const reason = error instanceof Error ? error.message : "Worktree creation failed";
						throw invalid("args", reason, { message: messages.message("gitFailure", reason) });
					}
				},
			};
		},
		{
			admit(params, principal, self) {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(deny("Only people may choose worktrees"));
				return self.derive([placeAccess(params, caller, self)], ([access]) =>
					access.kind === "use" ? allow({}) : deny("Machine Use required"),
				);
			},
		},
	);
}
