import {
	allow,
	appendedPath,
	constant,
	type Context,
	defineFacet,
	deny,
	type FolderPath,
	invalid,
	type MessageData,
	pathBelow,
	Workspace,
	type WorkspaceId,
	withTicks,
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
import { messages, WorktreeError } from "./messages.ts";
import { Worktrees } from "./contract.ts";
import { liveSessions, usage } from "./usage.ts";
import { checkIndex, create, discardSessionWorktree, inspect, mergedInto, select, type Run } from "./worktree-git.ts";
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
				const joined = appendedPath(root, prefix);
				if (!joined) throw new WorktreeError(messages.message("outside"));
				const folder = await resolve(joined);
				if ((await git("-C", folder, "rev-parse", "--show-toplevel")) !== root)
					throw new WorktreeError(messages.message("outside"));
				return folder;
			}
			async function request<T>(
				folder: string,
				ctx: Context,
				run: (git: Run, resolve: (path: string) => Promise<FolderPath>) => Promise<T>,
				onFailure?: (detail: MessageData) => T,
			) {
				try {
					if (kind.kind.value !== Project.name) throw new WorktreeError(messages.message("coding"));
					const at = await reachMachine(things, connections.value, workspace, machine, ctx);
					if (!at) throw new WorktreeError(messages.message("machineUnavailable"));
					const resolve = async (path: string) => {
						const result = await placedFolder(at.env, path, ctx);
						if (!result.ok) throw Error(result.error.message);
						return result.value;
					};
					return await run(runner(at, await resolve(folder), ctx), resolve);
				} catch (error) {
					const message = error instanceof WorktreeError
						? error.detail
						: error instanceof Error
							? messages.message("error", error.message)
							: messages.message("gitOperation");
					if (onFailure) return onFailure(message);
					throw invalid("args", messages.render(message), { message });
				}
			}
			// A session's own use may be ignored only in the preview. The actual
			// removal below always scans again, with no session excluded.
			async function impact(session: WorkspaceId, folder: string, ctx: Context) {
				return request(folder, ctx, async (git, resolve) => {
					const repo = await inspect(git, workspace);
					const row = repo.rows.find((r) => r.root === repo.root);
					const main = repo.rows.find((r) => r.main);
					if (row?.main) throw new WorktreeError(messages.message("mainProtected"));
					if (!main || !row || row.locked || !row.branch)
						throw new WorktreeError(messages.message("notRemovable"));
					const placed = await resolve(folder);
					const used = await folders(ctx);
					if (!used.some((ref) => ref.session === session && ref.folder === placed && ref.archive === undefined))
						throw new WorktreeError(messages.message("sessionChanged"));
					const others = new Map(
						used
							.filter((ref) => ref.session !== session && pathBelow(row.root, ref.folder) !== undefined)
							.map((ref) => [ref.session, ref.archive]),
					);
					const sessions: string[] = [],
						archives: string[] = [];
					// Resolve names with the person's access only; inaccessible rows still block removal.
					await runtime.value.host.root(
						async (root) => {
							const own = await root.get(Workspace, { workspace: session });
							if (
								!own.makes ||
								own.info.value.kind !== SessionWorkspace.name ||
								own.info.value.parent !== workspace
							)
								throw new WorktreeError(messages.message("sessionUnavailable"));
							for (const [id, archive] of others) {
								if (archive !== undefined) {
									archives.push(archive);
									continue;
								}
								try {
									const ref = await root.get(Workspace, { workspace: id });
									if (ref.makes) sessions.push(ref.info.value.name);
								} catch {
									ctx.abortSignal?.throwIfAborted();
								}
							}
						},
						ctx,
						{ principal },
					);
					const target = { root: await resolve(row.root), branch: row.branch, head: row.head };
					const blocked = others.size > 0;
					if (!blocked) await checkIndex(git, row.root);
					return {
						target,
						main: await resolve(main.root),
						sessions,
						archives,
						inUse: blocked,
						mergedInto: blocked ? null : await mergedInto(git, repo, row),
					};
				});
			}
			return {
				impact: ({ session, folder }, ctx) => impact(session, folder, ctx),
				deleteWithTree: async ({ session, folder, main, target, deleteMergedInto }, ctx) => {
					const now = await impact(session, folder, ctx);
					if (
						now.inUse ||
						now.main !== main ||
						now.target.root !== target.root ||
						now.target.branch !== target.branch ||
						now.target.head !== target.head ||
						(deleteMergedInto !== undefined && deleteMergedInto !== now.mergedInto)
					)
						throw invalid("args", "Refresh and review the worktree again.", { message: messages.message("refreshReview") });
					// Never perform the person's Delete through a privileged server context.
					await runtime.value.host.root(
						async (root) => {
							const move = withTicks(await root.get(Workspace, { workspace }), "move");
							if (!move)
								throw invalid("args", "Session deletion not permitted.", { message: messages.message("notPermitted") });
							await move.removeWorkspace({ workspace: session }, root);
						},
						ctx,
						{ principal },
					);
					// The session is already gone. Return cleanup failures as data, not a failed delete.
					return request<MessageData | null>(
						now.main,
						ctx,
						async (git) => {
							await discardSessionWorktree(
								git,
								workspace,
								now.target,
								async () =>
									!(await folders(ctx)).some((ref) => pathBelow(now.target.root, ref.folder) !== undefined),
								deleteMergedInto,
							);
							return null;
						},
						(detail) => detail,
					);
				},
				source: ({ folder }, ctx) =>
					request(folder, ctx, async (git, resolve) => {
						try {
							const { root, current, head, branches } = await inspect(git, workspace);
							return { root: await resolve(root), current, head, branches };
						} catch (error) {
							if (error instanceof NotRepository) return null;
							throw error;
						}
					}),
				create: ({ folder, plan }, ctx) =>
					request(folder, ctx, async (git, resolve) => {
						const repo = await inspect(git, workspace);
						const target = await create(git, repo, plan);
						select(await inspect(git, workspace), target);
						return {
							folder: await checkedFolder(git, resolve, target.root, repo.prefix),
							target: { ...target, root: await resolve(target.root) },
						};
					}),
				select: ({ folder, target }, ctx) =>
					request(folder, ctx, async (git, resolve) => {
						const repo = await inspect(git, workspace);
						const row = select(repo, target);
						return checkedFolder(git, resolve, row.root, repo.prefix);
					}),
			};
		},
		{
			admit(params, principal, self) {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(deny("Only people may manage worktrees", messages.message("peopleOnly")));
				return self.derive([placeAccess(params, caller, self)], ([access]) =>
					access.kind === "use" ? allow({}) : deny("Machine Use required", messages.message("machineUse")),
				);
			},
		},
	);
});
