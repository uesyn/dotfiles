import {
	allow,
	appendedPath,
	constant,
	type Context,
	defineFacet,
	deny,
	type EpochMs,
	type FolderPath,
	type Host,
	type PiRoamPrincipal,
	invalid,
	type MessageData,
	pathBelow,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machines } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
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
import { Archive, Worktrees } from "./contract.ts";
import { archivesOf, liveSessions, usage } from "./usage.ts";
import { checkClean, checkIndex, create, discardSessionWorktree, inspect, mergedInto, select, type Run } from "./worktree-git.ts";
import { NotRepository, runner } from "./worktree-runner.ts";

async function verifyArchive(
	host: Host<PiRoamPrincipal>,
	principal: PiRoamPrincipal,
	workspace: WorkspaceId,
	session: WorkspaceId,
	archivedAt: EpochMs,
	ctx: Context,
) {
	const rows = await archivesOf(host, principal, workspace, ctx);
	if (rows.get(session)?.archivedAt !== archivedAt)
		throw invalid("args", "Archive changed", { message: messages.message("archiveChanged") });
}

// Both paths recheck the archive generation and delete through the person's Move,
// never through the privileged reader. The host offers no atomic conditional delete.
async function removeSession(
	host: Host<PiRoamPrincipal>,
	principal: PiRoamPrincipal,
	workspace: WorkspaceId,
	session: WorkspaceId,
	archivedAt: EpochMs | undefined,
	ctx: Context,
) {
	await host.root(
		async (root) => {
			const move = withTicks(await root.get(Workspace, { workspace }), "move");
			if (!move)
				throw invalid("args", "Session deletion not permitted.", { message: messages.message("notPermitted") });
			if (archivedAt !== undefined) await verifyArchive(host, principal, workspace, session, archivedAt, ctx);
			await move.removeWorkspace({ workspace: session }, root);
		},
		ctx,
		{ principal },
	);
	return null;
}

export default defineFacet((host) => {
	serveSelections(host, [liveSessions]);
	// Archived workspaces cannot be opened. Resolve their folders from the registered
	// session source, never from a client path or by temporarily restoring the session.
	host.serve(
		Archive,
		({ workspace }, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const sources = self.registry(PlaceFolders);
			return {
				location: async ({ session, archivedAt }, ctx) => {
					const server = runtime.value.host;
					const source = sources.value.get(SessionWorkspace.name)?.value.source;
					if (!source) return null;
					await verifyArchive(server, principal, workspace, session, archivedAt, ctx);
					const machines = await server.root(async (root) => {
						const parent = await root.get(Workspace, { workspace });
						if (!withTicks(parent, "move") || parent.info.value.kind !== Project.name) return [];
						const list = await root.get(Machines, { workspace });
						const watch = await list.machines.watch(root);
						try {
							return list.machines.value.rows;
						} finally {
							await watch.stop();
						}
					}, ctx, { principal });
					return server.root(async (root) => {
						let chosen: Location | null = null;
						for (const { machine, access } of machines) {
							if (access !== "use") continue;
							const ref = await root.get(source, { workspace: session, machine });
							const watch = await ref.folders.watch(root);
							try {
								// This set includes subagents. Never guess between multiple locations.
								for (const folder of ref.folders.value) {
									if (chosen) return null;
									chosen = { machine, folder };
								}
							} finally {
								await watch.stop();
							}
						}
						return chosen;
					}, ctx);
				},
				remove: ({ session, archivedAt }, ctx) =>
					removeSession(runtime.value.host, principal, workspace, session, archivedAt, ctx),
			};
		},
		{
			admit: (_, principal) =>
				constant(callerOfPrincipal(principal).kind === "person"
					? allow({})
					: deny("Only people may manage archives", messages.message("peopleOnly"))),
		},
	);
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
			async function impact(session: WorkspaceId, folder: string, archivedAt: EpochMs | undefined, ctx: Context) {
				return request(folder, ctx, async (git, resolve) => {
					const repo = await inspect(git, workspace);
					const row = repo.rows.find((r) => r.root === repo.root);
					const main = repo.rows.find((r) => r.main);
					if (row?.main) throw new WorktreeError(messages.message("mainProtected"));
					if (!main || !row || row.locked || !row.branch)
						throw new WorktreeError(messages.message("notRemovable"));
					const placed = await resolve(folder);
					const used = await folders(ctx);
					if (!used.some((ref) => ref.session === session && ref.folder === placed && ref.archive?.archivedAt === archivedAt))
						throw new WorktreeError(messages.message("sessionChanged"));
					const others = new Map(
						used
							.filter((ref) => ref.session !== session && pathBelow(row.root, ref.folder) !== undefined)
							.map((ref) => [ref.session, ref.archive?.name]),
					);
					const sessions: string[] = [],
						archives: string[] = [];
					// Resolve names with the person's access only; inaccessible rows still block removal.
					await runtime.value.host.root(
						async (root) => {
							if (archivedAt === undefined) {
								const own = await root.get(Workspace, { workspace: session });
								if (!own.makes || own.info.value.kind !== SessionWorkspace.name || own.info.value.parent !== workspace)
									throw new WorktreeError(messages.message("sessionUnavailable"));
							} else {
								// Recheck uniqueness on the server, even if a caller supplied a
								// valid subagent folder from a session with multiple locations.
								const archive = await root.get(Archive, { workspace });
								const chosen = await archive.location({ session, archivedAt }, root);
								if (chosen?.machine !== machine || chosen.folder !== placed)
									throw new WorktreeError(messages.message("sessionChanged"));
							}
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
					if (!blocked) {
						await checkIndex(git, row.root);
						if (archivedAt !== undefined) await checkClean(git, row.root);
					}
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
				impact: ({ session, folder, archivedAt }, ctx) => impact(session, folder, archivedAt, ctx),
				deleteWithTree: async ({ session, folder, archivedAt, main, target, deleteMergedInto }, ctx) => {
					const now = await impact(session, folder, archivedAt, ctx);
					if (
						now.inUse ||
						now.main !== main ||
						now.target.root !== target.root ||
						now.target.branch !== target.branch ||
						now.target.head !== target.head ||
						(deleteMergedInto !== undefined && deleteMergedInto !== now.mergedInto)
					)
						throw invalid("args", "Refresh and review the worktree again.", { message: messages.message("refreshReview") });
					await removeSession(runtime.value.host, principal, workspace, session, archivedAt, ctx);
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
								archivedAt !== undefined,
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
