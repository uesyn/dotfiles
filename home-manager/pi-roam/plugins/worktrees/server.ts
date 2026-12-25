import {
	allow,
	constant,
	type Context,
	defineFacet,
	deny,
	type FolderPath,
	invalid,
	pathBelow,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	callerOfPrincipal,
	placedFolder,
	ServerRuntime,
	serveSelections,
	Things,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess, PlaceFolders } from "@earendil-works/pi-roam/v1/server/files";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { messages, Worktrees } from "./contract.ts";
import { liveSessions, usage } from "./usage.ts";
import { create, dirty, inspect, remove, select, type Run } from "./worktree-git.ts";
import { NotRepository, runner } from "./worktree-runner.ts";

export default defineFacet((host) => {
	serveSelections(host, [liveSessions]);
	host.serve(
		Worktrees,
		({ workspace, machine }, principal, _admitted, self) => {
			const things = self.get(Things, {});
			const kind = self.get(WorkspaceKindOf, { workspace });
			const connections = self.registry(MachineConnections);
			const runtime = self.registry(ServerRuntime);
			const sources = self.registry(PlaceFolders);
			const folders = (ctx: Context) =>
				usage(
					runtime.value.host,
					principal,
					workspace,
					machine,
					sources.value.get(SessionWorkspace.name)?.value.source,
					ctx,
				);
			async function checkedFolder(
				git: Run,
				resolve: (path: string) => Promise<FolderPath>,
				root: string,
				prefix: string,
			) {
				const folder = await resolve(`${root}/${prefix}`);
				if ((await git("-C", folder, "rev-parse", "--show-toplevel")) !== root)
					throw Error("Project subfolder is outside this checkout");
				return folder;
			}
			async function request<T>(
				folder: FolderPath,
				ctx: Context,
				run: (git: Run, resolve: (path: string) => Promise<FolderPath>) => Promise<T>,
			) {
				try {
					if (kind.kind.value !== Project.name) throw Error("Select a Coding project");
					const at = await reachMachine(things, connections.value, workspace, machine, ctx);
					if (!at) throw Error("Machine unavailable");
					const resolve = async (path: string) => {
						const result = await placedFolder(at.env, path, ctx);
						if (!result.ok) throw Error(result.error.message);
						return result.value;
					};
					return await run(runner(at, await resolve(folder), ctx), resolve);
				} catch (error) {
					const reason = error instanceof Error ? error.message : "Git operation failed";
					throw invalid("args", reason, { message: messages.message("error", reason) });
				}
			}
			return {
				// The start screen needs refs, not status and usage scans of every checkout.
				source: ({ folder }, ctx) =>
					request(folder, ctx, async (git) => {
						try {
							const { root, prefix, current, head, branches } = await inspect(git, workspace);
							return { root: root as FolderPath, prefix, current, head, branches };
						} catch (error) {
							if (error instanceof NotRepository) return null;
							throw error;
						}
					}),
				inspect: ({ folder }, ctx) =>
					request(folder, ctx, async (git) => {
						const { parent: _, rows, ...repo } = await inspect(git, workspace);
						const used = await folders(ctx);
						const visible = [];
						for (const row of rows)
							visible.push({
								...row,
								root: row.root as FolderPath,
								inUse: used.some((path) => pathBelow(row.root, path) !== undefined),
								dirty: await dirty(git, row.root).catch(() => true),
							});
						return { ...repo, root: repo.root as FolderPath, rows: visible };
					}),
				create: ({ folder, plan }, ctx) =>
					request(folder, ctx, async (git, resolve) => {
						const repo = await inspect(git, workspace);
						const target = await create(git, repo, plan);
						select(await inspect(git, workspace), target);
						return {
							folder: await checkedFolder(git, resolve, target.root, repo.prefix),
							target: { ...target, root: target.root as FolderPath },
						};
					}),
				select: ({ folder, target }, ctx) =>
					request(folder, ctx, async (git, resolve) => {
						const repo = await inspect(git, workspace);
						const row = select(repo, target);
						return checkedFolder(git, resolve, row.root, repo.prefix);
					}),
				remove: ({ folder, target }, ctx) =>
					request(folder, ctx, async (git) => {
						await remove(
							git,
							workspace,
							target,
							async () => !(await folders(ctx)).some((path) => pathBelow(target.root, path) !== undefined),
						);
						return null;
					}),
			};
		},
		{
			admit(params, principal, self) {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(deny("Only people may manage worktrees"));
				return self.derive([placeAccess(params, caller, self)], ([access]) =>
					access.kind === "use" ? allow({}) : deny("Machine Use required"),
				);
			},
		},
	);
});
