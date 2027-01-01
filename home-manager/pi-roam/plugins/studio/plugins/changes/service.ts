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
import { Latest, type LatestRow, type Comparison } from "../../review-sdk/latest.ts";
import { storageId, snapshotVersion, type Version } from "./version.ts";
import { Personal } from "./personal.ts";
import { confirmLatest, latestRange, markKey } from "./latest.ts";
import { machineCall } from "./machine.ts";
import { drainRemoved } from "./session-gc.ts";
import { messages } from "./messages.ts";
const stale = () => invalid("args", "Review expired", { message: messages.message("expired") });
const unavailable = () => invalid("args", "Review unavailable", { message: messages.message("unavailable") });
const stamp = (v: Version, comparison: Comparison) =>
	(comparison === "staged" ? "review:index:" : "review:") +
	storageId(JSON.stringify(v.kind === "deleted" ? null : [v.digest, v.executable]));
type Ticket = {
	comparison: Comparison;
	epoch: string;
	path: string;
	expected: number;
	version: Version;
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
					if (!root) throw unavailable();
					const identity = await machineCall(on, root, "", { kind: "identity" }, ctx).catch(() => {
						throw unavailable();
					});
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
				epoch?: string,
				expected?: number,
			) {
				const saved = await store.read({ owner: a.owner }, ctx);
				if (
					!saved ||
					(epoch !== undefined && saved.range.epoch !== epoch) ||
					(expected !== undefined &&
						(saved.marks.find((m) => m.path === markKey(path, comparison))?.generation ?? 0) !== expected)
				)
					throw stale();
				const { preview } = await machineCall(
					a.on,
					a.root,
					"",
					{ kind: "latest", folder: a.owner.folder, path, comparison, base: saved.range.base },
					ctx,
				).catch(() => {
					throw unavailable();
				});
				if (!preview) throw stale();
				const version = snapshotVersion(preview.current);
				if (!version) throw unavailable();
				await a.check();
				if ((await store.read({ owner: a.owner }, ctx))?.range.epoch !== saved.range.epoch) throw stale();
				return { preview, version, base: saved.range.base };
			}
			return {
				revision: self.derive([revision], ([n]) => n),
				scan: async ({ at, comparison = "latest" }, ctx) => {
					const a = await access(at, ctx);
					await drainRemoved(store, at.machine, a.on, a.check, ctx);
					const result = await latestRange(a, ctx, undefined, comparison).catch(() => {
						throw unavailable();
					});
					if (!result) throw stale();
					const rows = result.files.map(({ path, status, version, mark }): LatestRow => ({
						path,
						status,
						generation: mark?.generation ?? 0,
						...(version ? { stamp: stamp(version, comparison) } : {}),
						state: !version
							? "unknown"
							: !mark?.version
								? "new"
								: stamp(version, comparison) === stamp(mark.version, comparison)
									? "reviewed"
									: "again",
					}));
					return { root: a.root, ...result.range, head: result.head, partial: result.partial, rows };
				},
				history: async ({ at }, ctx) => {
					const a = await access(at, ctx);
					const commits = await machineCall(a.on, a.root, "", { kind: "history" }, ctx).catch(() => {
						throw unavailable();
					});
					await a.check();
					return commits;
				},
				count: async ({ at, epoch, base, comparison = "latest" }, ctx) => {
					const a = await access(at, ctx);
					if ((await store.read({ owner: a.owner }, ctx))?.range.epoch !== epoch) throw stale();
					const result = await machineCall(
						a.on,
						a.root,
						"",
						{ kind: "latest", base, comparison, folder: a.owner.folder },
						ctx,
					).catch(() => {
						throw unavailable();
					});
					await a.check();
					return { count: result.files.length, partial: !!result.partial };
				},
				change: async ({ at, epoch, base, comparison = "latest" }, ctx) => {
					const a = await access(at, ctx);
					const result = await latestRange(a, ctx, { expected: epoch, base }, comparison).catch(() => {
						throw unavailable();
					});
					if (!result) throw stale();
					if (result.range.epoch !== epoch) {
						for (const [id, t] of tickets) if (t.epoch === epoch) tickets.delete(id);
						refresh();
					}
					return null;
				},
				open: async ({ at, comparison = "latest", epoch, path, expected, view }, ctx) => {
					const a = await access(at, ctx);
					const { preview, version } = await read(a, path, ctx, comparison, epoch, expected);
					const display = randomUUID();
					for (const [id, t] of tickets) if (t.view === view) tickets.delete(id);
					if (tickets.size >= 128) tickets.delete(tickets.keys().next().value!);
					tickets.set(display, { comparison, epoch, path, expected, view, version, env: new WeakRef(a.on.env) });
					return { ...preview, stamp: stamp(version, comparison), display };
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
					if (!(await confirmLatest({ ...a, check }, t, ctx).catch(() => false))) throw stale();
					tickets.delete(display);
					refresh();
					return null;
				},
				undo: async ({ at, comparison = "latest", epoch, path, expected }, ctx) => {
					if (path.startsWith("/")) throw stale();
					const a = await access(at, ctx);
					await a.check();
					if (
						!(await store.mark(
							{ owner: a.owner, epoch, path: markKey(path, comparison), expected, version: null },
							ctx,
						))
					)
						throw stale();
					refresh();
					return null;
				},
				verify: async ({ at, path, range, side, line, quote }, ctx) => {
					const a = await access(at, ctx);
					const comparison = range.to.startsWith("review:index:") ? "staged" : "latest";
					const { base, preview, version } = await read(a, path, ctx, comparison);
					if (range.from !== base || range.to !== stamp(version, comparison)) throw stale();
					const file = side === "old" ? preview.before : preview.current;
					if (file.kind !== "file") throw stale();
					const lines = file.text.split("\n");
					if (lines.at(-1) === "") lines.pop();
					if (!quote.every((v, i) => lines[line - 1 + i] === v)) throw stale();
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
