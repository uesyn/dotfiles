import { randomUUID } from "node:crypto";
import {
	allow,
	deny,
	forbidden,
	invalid,
	type Ctx,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, placedFolder, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { PlaceFolders, placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { VcsBackends } from "@earendil-works/pi-roam/v1/server/vcs";
import { Latest, type LatestRow, type ReviewCursor, type Comparison } from "../../review-sdk/latest.ts";
import { Personal } from "./personal.ts";
import { confirmLatest, latestRange, markKey, stamp, targetOwner } from "./latest.ts";
import { reviewCall, unavailable } from "./machine.ts";
import { drainRemoved } from "./session-gc.ts";
import { messages } from "./messages.ts";
const stale = () => invalid("args", "Review expired", { message: messages.message("expired") });
type Ticket = {
	comparison: Comparison;
	epoch: string;
	path: string;
	expected: number;
	stamp: string;
	view: string;
	env: WeakRef<object>;
};
export function serveReview(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		Latest,
		({ session }, principal, _admission, self) => {
			const caller = callerOfPrincipal(principal),
				things = self.get(Things, {}),
				store = self.get(Personal, {});
			const runtime = self.registry(ServerRuntime),
				folders = self.registry(PlaceFolders),
				machines = self.registry(MachineConnections),
				backends = self.registry(VcsBackends);
			const revision = self.writable(0),
				tickets = new Map<string, Ticket>();
			const refresh = () => revision.set(revision.value + 1);
			async function access(at: LocationInput, ctx: Ctx) {
				async function authorize() {
					const reach = await placeReachNow(things, { workspace: session, machine: at.machine }, caller, ctx);
					if (caller.kind !== "person" || reach.kind !== "use") {
						tickets.clear();
						throw forbidden("Machine Use required", { message: messages.message("denied") });
					}
					return caller.person;
				}
				const person = await authorize();
				async function resolve() {
					const source = folders.value.get(SessionWorkspace.name)?.value.source;
					const on = await reachMachine(things, machines.value, session, at.machine, ctx);
					const git = [...backends.value.values()].find((b) => b.value.name === "git")?.value;
					if (!source || !on || !git) throw unavailable();
					const placed = await placedFolder(on.env, at.folder, ctx);
					if (!placed.ok) throw unavailable();
					const folder = placed.value;
					const configured = await runtime.value.host.root(async (c) => {
						const ref = await c.get(source, { workspace: session, machine: at.machine });
						const watch = await ref.folders.watch(c);
						try {
							return ref.folders.value.includes(folder);
						} finally {
							await watch.stop();
						}
					}, ctx);
					if (!configured) throw stale();
					const root = await git.root(on.env, folder, ctx);
					if (!root) throw invalid("args", "Git working tree required", { message: messages.message("noGitRoot") });
					const identity = await reviewCall(on, root, { kind: "identity" }, ctx);
					return { root, on, folder, worktree: JSON.stringify([root, identity]) };
				}
				const { root, on, folder, worktree } = await resolve();
				const owner = { person, session, machine: at.machine, folder, worktree };
				async function check() {
					ctx.abortSignal?.throwIfAborted();
					await authorize();
					const now = await resolve();
					if (now.on.env !== on.env || now.worktree !== worktree || now.folder !== folder) throw stale();
				}
				return { root, on, owner, store, check };
			}
			type Access = Awaited<ReturnType<typeof access>>;
			async function read(
				a: Access,
				path: string,
				ctx: Ctx,
				comparison: Comparison,
				request: { epoch: string; expected: number; cursor?: ReviewCursor; ifNoneMatch?: string }
					| { quoteSide: "old" | "new"; cursor: ReviewCursor },
			) {
				const { epoch, expected, ifNoneMatch } = "epoch" in request ? request : {};
				const quoteSide = "quoteSide" in request ? request.quoteSide : undefined;
				const owner = targetOwner(a.owner, comparison);
				const query = expected === undefined ? { owner } : { owner, path: markKey(path, comparison) };
				const saved = await store.lookup(query, ctx);
				if (
					!saved ||
					(epoch !== undefined && saved.range.epoch !== epoch) ||
					(expected !== undefined && saved.generation !== expected)
				)
					throw stale();
				const { preview, version, conflict } = await reviewCall(
					a.on,
					a.root,
					{ kind: "latest", folder: a.owner.folder, path, comparison, base: saved.range.base, ...request.cursor, ifNoneMatch, quoteSide },
					ctx,
				);
				if (!preview) throw stale();
				if (!version) throw unavailable();
				await a.check();
				// The path may have been confirmed or undone while its diff was loading.
				const current = await store.lookup(query, ctx);
				if (current?.range.epoch !== saved.range.epoch || current.generation !== saved.generation) throw stale();
				return { preview, version, conflict, base: saved.range.base };
			}
			return {
				revision: self.derive([revision], ([n]) => n),
				scan: async ({ at, comparison = "latest" }, ctx) => {
					const a = await access(at, ctx);
					await drainRemoved(store, at.machine, a.on, a.check, ctx);
					const result = await latestRange(a, ctx, comparison);
					if (!result) throw stale();
					const rows = result.files.map(({ path, stage, index, mark, indexMark, ...file }): LatestRow => {
						const snapshot = ({ status, version, overLimit }: typeof file, target: Comparison, saved: typeof mark) => {
							const id = version && stamp(version, target, stage === "conflict");
							return {
								status,
								generation: saved?.generation ?? 0,
								...(overLimit ? { overLimit } : {}),
								...(id ? { stamp: id } : {}),
								state: !id || stage === "conflict" ? "unknown" : !saved?.version ? "new" :
									id === stamp(saved.version, target) ? "reviewed" : "again",
							} satisfies NonNullable<LatestRow["index"]>;
						};
						return {
							path,
							...snapshot(file, stage === "indexOnly" ? "staged" : comparison, mark),
							...(stage ? { stage } : {}),
							...(index ? { index: snapshot(index, "staged", indexMark) } : {}),
						};
					});
					return { root: a.root, ...result.range, head: result.head, partial: result.partial, conflicts: result.conflicts, rows };
				},
				history: async ({ at }, ctx) => {
					const a = await access(at, ctx);
					const commits = await reviewCall(a.on, a.root, { kind: "history" }, ctx);
					await a.check();
					return commits;
				},
				open: async ({ at, comparison = "latest", epoch, path, expected, view, cursor, ifNoneMatch }, ctx) => {
					const a = await access(at, ctx);
					const { preview, version, conflict } = await read(a, path, ctx, comparison, { epoch, expected, cursor, ifNoneMatch });
					const display = randomUUID();
					for (const [id, t] of tickets) if (t.view === view) tickets.delete(id);
					if (tickets.size >= 128) tickets.delete(tickets.keys().next().value!);
					const id = stamp(version, comparison, conflict);
					if (conflict) return { ...preview, stamp: id, display };
					tickets.set(display, { comparison, epoch, path, expected, view, stamp: id, env: new WeakRef(a.on.env) });
					return { ...preview, stamp: id, display };
				},
				confirm: async ({ at, comparison = "latest", epoch, path, expected, display }, ctx) => {
					const a = await access(at, ctx);
					const t = tickets.get(display);
					if (
						!t ||
						t.comparison !== comparison ||
						t.epoch !== epoch ||
						t.path !== path ||
						t.expected !== expected ||
						t.env.deref() !== a.on.env
					)
						throw stale();
					const check = async () => {
						await a.check();
						if (tickets.get(display) !== t) throw stale();
					};
					if (!(await confirmLatest({ ...a, check }, t, ctx))) throw stale();
					tickets.delete(display);
					refresh();
					return null;
				},
				markListed: async ({ at, comparison = "latest", ...row }, ctx) => {
					const a = await access(at, ctx);
					if (!(await confirmLatest(a, { ...row, comparison }, ctx))) throw stale();
					refresh();
					return null;
				},
				markBatch: async ({ at, comparison = "latest", epoch, rows }, ctx) => {
					const a = await access(at, ctx);
					let marked = 0;
					try {
						for (const row of rows) {
							ctx.abortSignal?.throwIfAborted();
							if (await confirmLatest(a, { ...row, comparison, epoch }, ctx)) marked++;
						}
						return marked;
					} finally {
						// A later refusal must not hide earlier writes or stale files.
						refresh();
					}
				},
				undo: async ({ at, comparison = "latest", epoch, path, expected }, ctx) => {
					if (path.startsWith("/")) throw stale();
					const a = await access(at, ctx);
					await a.check();
					if (
						!(await store.mark(
							{
								owner: targetOwner(a.owner, comparison),
								epoch,
								path: markKey(path, comparison),
								expected,
								version: null,
							},
							ctx,
						))
					)
						throw stale();
					refresh();
					return null;
				},
				verify: async ({ at, path, range, side, line, quote }, ctx) => {
					const a = await access(at, ctx);
					const comparison = range.to.startsWith("review:commit:")
						? range.from
						: range.to.startsWith("review:index:")
							? "staged"
							: "latest";
					const { base, preview, version, conflict } = await read(a, path, ctx, comparison, {
						quoteSide: side, cursor: { line, column: 0 },
					});
					if (range.from !== base || range.to !== stamp(version, comparison, conflict)) throw stale();
					const file = side === "old" ? preview.before : preview.current;
					if (file.kind !== "file") throw stale();
					const lines = file.text.split("\n");
					if (lines.at(-1) === "") lines.pop();
					if (preview.next && preview.next.line < line + quote.length) throw stale();
					if (!quote.every((v, i) => lines[i] === v)) throw stale();
					return a.root;
				},
			};
		},
		{
			admit: ({ session }, principal, self) =>
				self.derive([givesTo(self, session, callerOfPrincipal(principal))], ([given]) =>
					principal.kind === "person" && Object.hasOwn(given, session)
						? allow({})
						: deny("Session person required", messages.message("denied")),
				),
		},
	);
}
