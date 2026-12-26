import {
	allow,
	constant,
	type Context,
	defineFacet,
	deny,
	type FolderPath,
	invalid,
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
import { messages, Worktrees } from "./contract.ts";
import { liveSessions, usage } from "./usage.ts";
import {
	changes,
	type FileCheck,
	create,
	dirty,
	inspect,
	mergedInto,
	remove,
	select,
	type Run,
} from "./worktree-git.ts";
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
				run: (git: Run, resolve: (path: string) => Promise<FolderPath>, regular: FileCheck) => Promise<T>,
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
					return await run(runner(at, await resolve(folder), ctx), resolve, async (path) => {
						const info = await at.env.fileInfo(path, ctx);
						if (!info.ok || info.value.kind !== "file") return false;
						const canonical = await at.env.canonicalPath(path, ctx);
						return canonical.ok && canonical.value === path;
					});
				} catch (error) {
					const reason = error instanceof Error ? error.message : "Git operation failed";
					throw invalid("args", reason, { message: messages.message("error", reason) });
				}
			}
			// A session's own use may be ignored only in the preview. The actual
			// removal below always scans again, with no session excluded.
			async function impact(session: WorkspaceId, folder: FolderPath, ctx: Context) {
				return request(folder, ctx, async (git, resolve, regular) => {
					const repo = await inspect(git, workspace);
					const row = repo.rows.find((r) => r.root === repo.root);
					const main = repo.rows.find((r) => r.main);
					if (row?.main) throw Error("The main checkout is protected.");
					if (!main || !row || row.locked || !row.branch) throw Error("Not a removable project worktree.");
					const used = await folders(ctx);
					if (!used.some((ref) => ref.session === session && ref.folder === folder && ref.archive === undefined))
						throw Error("Session folder changed.");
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
								throw Error("Session unavailable.");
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
					const target = { root: row.root as FolderPath, branch: row.branch, head: row.head };
					const blocked = others.size > 0;
					return {
						target,
						main: await resolve(main.root),
						sessions,
						archives,
						inUse: blocked,
						mergedInto: blocked ? null : await mergedInto(git, repo, row),
						...(blocked ? { changes: [], snapshot: "" } : await changes(git, row.root, regular)),
					};
				});
			}
			return {
				impact: ({ session, folder }, ctx) => impact(session, folder, ctx),
				deleteWithTree: async ({ session, folder, main, target, snapshot, discard, deleteMergedInto }, ctx) => {
					const now = await impact(session, folder, ctx);
					if (
						now.inUse ||
						now.main !== main ||
						now.target.root !== target.root ||
						now.target.branch !== target.branch ||
						now.target.head !== target.head ||
						now.snapshot !== snapshot ||
						(now.changes.length && discard !== target.branch) ||
						(deleteMergedInto !== undefined && deleteMergedInto !== now.mergedInto)
					)
						throw invalid("args", "Refresh and review the worktree again.");
					// Never perform the person's Delete through a privileged server context.
					await runtime.value.host.root(
						async (root) => {
							const move = withTicks(await root.get(Workspace, { workspace }), "move");
							if (!move) throw invalid("args", "Session deletion not permitted.");
							await move.removeWorkspace({ workspace: session }, root);
						},
						ctx,
						{ principal },
					);
					try {
						await request(main, ctx, async (git, _resolve, regular) =>
							remove(
								git,
								workspace,
								target,
								async () =>
									!(await folders(ctx)).some((ref) => pathBelow(target.root, ref.folder) !== undefined),
								deleteMergedInto,
								{ snapshot, regular, ...(discard === undefined ? {} : { discard }) },
							),
						);
						return null;
					} catch (error) {
						return `Session deleted. Check Worktrees before retrying cleanup. ${error instanceof Error ? error.message : "Git operation failed"}`;
					}
				},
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
						const snapshot = await inspect(git, workspace);
						const { parent: _, rows, ...repo } = snapshot;
						const used = await folders(ctx);
						const visible = [];
						for (const row of rows) {
							const inUse = used.some(({ folder: path }) => pathBelow(row.root, path) !== undefined);
							const changed = await dirty(git, row.root).catch(() => true);
							const candidate = !inUse && !changed && !row.locked && row.root !== repo.root;
							visible.push({
								...row,
								root: row.root as FolderPath,
								inUse,
								dirty: changed,
								mergedInto: candidate ? await mergedInto(git, snapshot, row) : null,
							});
						}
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
				remove: ({ folder, target, deleteMergedInto }, ctx) =>
					request(folder, ctx, async (git) => {
						await remove(
							git,
							workspace,
							target,
							async () =>
								!(await folders(ctx)).some(({ folder: path }) => pathBelow(target.root, path) !== undefined),
							deleteMergedInto,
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
