// `Vcs { session }` on the server: a session's review for a person or an agent present in it (`givesTo`). Each call
// naming a location reads what the caller reaches on its machine at the session (`placeReachNow`: Use or Read for a
// person, Work for an agent), reaches the machine anew, places the folder and asks the backends, highest priority
// first, for the repository holding it. A person with Read alone reads only a repository inside the session's folders
// (the folder and the repository's root both in them), so a thread cannot read lines from elsewhere on the machine. The
// comments are the session's (`CommentsStore`); SessionAccess grants posting and editing; only people see unconfirmed deliveries.

import { Latest } from "../../review-sdk/latest.ts";
import { createHash } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	type Admission,
	type AdmitSelf,
	allow,
	appendedPath,
	type Caller,
	type Context,
	type Ctx,
	callerKeyOf,
	deny,
	type FacetHost,
	type FolderPath,
	forbidden,
	invalid,
	isFullPath,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type TableItem,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import {
	callerOfPrincipal,
	givesTo,
	placedFolder,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { inFolders, outsideFolders, placeReachNow, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { type VcsBackend, VcsBackends } from "@earendil-works/pi-roam/v1/server/vcs";
import { type Anchor, type CommentId, type NewAnchor, MEDIA_BYTES_MAX, QUOTE_LINES_MAX, Vcs } from "./contract.ts";
import { messages } from "./messages.ts";
import { history, clip } from "./budget.ts";
import { type Deliveries, sendComment } from "./send.ts";
import { CommentsStore } from "./store.ts";

/** A repository as a call found it: the machine's host and repository root. */
type Found = { readonly host: MachineHost; readonly root: FolderPath };

/** Serves `Vcs` on `host`: for a person or an agent present in the session. */
export function serveVcs(host: FacetHost<PiRoamPrincipal>, deliveries: Deliveries): void {
	host.serve(
		Vcs,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const store = self.get(CommentsStore, {});
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const backends = self.registry(VcsBackends);
			const runtime = self.registry(ServerRuntime);
			const includeDrafts = caller.kind === "person";
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(caller) });
			const requireTick = (tick: "configure" | "send") => {
				if (!answer.value?.ticks.includes(tick))
					throw forbidden(`Threads requires session ${tick} access.`, {
						message: tick === "send" ? messages.message("sendRequired") : messages.message("configureRequired"),
					});
			};
			// The session's send tick is people-only. Its own agents are editors.
			const requirePost = () => requireTick(caller.kind === "person" ? "send" : "configure");
			const requireEdit = () => {
				if (caller.kind !== "person")
					throw forbidden("Only people can edit or delete comments.", {
						message: messages.message("peopleEdit"),
					});
				requireTick("configure");
			};
			async function deliver(comment: CommentId, expected: string, ctx: Ctx<PiRoamPrincipal>) {
				if (caller.kind !== "person")
					throw forbidden("Only people send comments", { message: messages.message("peopleSend") });
				const server = runtime.value.host;
				await deliveries.send(
					session,
					comment,
					async (publishOnly) => {
						requireTick("send");
						const row = await store.getComment({ session, comment }, ctx);
						if (row.state !== "draft" || row.author.kind !== "person" || row.author.person !== caller.person)
							throw invalid("args", "Not your pending comment", { message: messages.message("nothingToSend") });
						// A collaborator may have edited the shared row since the author saw it.
						if (row.body !== expected)
							throw invalid("args", "Comment changed", { message: messages.message("commentChanged") });
						if (!publishOnly) await sendComment(server, session, row, ctx);
					},
					async () => {
						// Finish publication even if the sending browser disconnects after acceptance.
						await server.root(
							async (root) => (await root.get(CommentsStore, {})).open({ session, comments: [comment] }, root),
							BACKGROUND_CONTEXT,
						);
					},
				);
				return null;
			}
			async function post(body: string, saved: Promise<{ comment: CommentId }>, ctx: Ctx<PiRoamPrincipal>) {
				const row = await saved;
				// SessionRemoved may have cleared this session while the insert was in flight.
				// Check after commit; archived sessions still have a workspace and keep their rows.
				let removed: boolean;
				try {
					removed = (await things.archivedOf({ workspaces: [session] }, ctx)).length === 0;
				} catch {
					// A failed lookup does not undo the insert. People can retry delivery by ID;
					// agents already wrote an open comment and have nothing to send.
					return caller.kind === "person" ? { ...row, pending: true } : row;
				}
				if (removed) {
					await store.clear({ session }, ctx);
					throw forbidden("Threads: session removed", { message: messages.message("notPresent") });
				}
				if (caller.kind !== "person") return row;
				try {
					await deliver(row.comment, body, ctx);
					return row;
				} catch {
					// The row already exists. The UI must retry by ID, never insert it twice.
					return { ...row, pending: true };
				}
			}
			return {
				comments: self.list("comments", [[store.comments.ofSession, { session, includeDrafts }]]).value,
				list: async ({ thread, all, offset, bodyOffset }, ctx) => {
					const { page, more } = history(
						await store.list({ session, includeDrafts: false }, ctx),
						thread,
						!!all,
						offset ?? 0,
					);
					return {
						more,
						page: page.map((r) => ({
							...r,
							body: clip(r.body.slice(bodyOffset ?? 0), thread ? 1201 : 140),
							anchor: { ...r.anchor, quote: thread && !r.parent ? [clip(r.anchor.quote.join("\n"), 480)] : [] },
						})),
					};
				},
				region: async ({ thread }, ctx) => {
					await deliveries.wait(session, thread, ctx);
					return store.region({ session, thread, includeDrafts: false }, ctx);
				},
				preview: ({ thread }, ctx) => {
					if (caller.kind !== "person")
						throw forbidden("Only people can preview a selection.", {
							message: messages.message("peoplePreview"),
						});
					return store.region({ session, thread, includeDrafts: true }, ctx);
				},
				source: async ({ machine, root: input, anchor, body, selection }, ctx) => {
					requirePost();
					const region = selection?.region;
					if (
						region &&
						(region.left >= region.right ||
							region.top >= region.bottom ||
							anchor.line !== region.page ||
							anchor.endLine !== region.page)
					)
						throw invalid("args", "Invalid page or rectangle", {
							message: messages.message("invalidRegion"),
						});
					if (
						caller.kind !== "person" ||
						!anchor.quote ||
						anchor.side !== "new" ||
						anchor.quote.length !== anchor.endLine - anchor.line + 1 ||
						!isFullPath(input) ||
						/[\\/]/.test(anchor.path) ||
						[".", ".."].includes(anchor.path)
					)
						throw invalid("args", "Invalid source selection", {
							message: messages.message("invalidSource"),
						});
					const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
					if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
					const on = await reached(things, keep.value, session, machine, ctx);
					const folder = reach.kind === "read" ? await reachablePath(on, reach, session, input, ctx) : input;
					const placed = await placedFolder(on.env, folder, ctx);
					if (!placed.ok)
						throw invalid("args", "Invalid source folder", { message: messages.message("invalidSource") });
					const root = placed.value;
					if (reach.kind === "read" && !inFolders(reach.folders, root)) throw outsideFolders(root);
					if (region || reach.kind === "read") {
						const path = await reachablePath(on, reach, session, appendedPath(root, anchor.path)!, ctx);
						if (region) await verifyMedia(on, path, region.hash, ctx);
					}
					requirePost();
					return post(
						body,
						store.add(
							{
								session,
								snapshot: selection?.data,
								anchor: {
									...anchor,
									...(region ? { region } : {}),
									quote: anchor.quote,
									machine,
									root,
									range: { from: "source", to: "source" },
								},
								body,
								...authorOf(principal, caller),
								state: "draft",
							},
							ctx,
						),
						ctx,
					);
				},
				comment: async ({ at, anchor, body }, ctx) => {
					requirePost();
					const found = await foundAt({ things, keep: keep.value, backends: backends.value }, session, at, caller, ctx);
					if (anchor.range?.to.startsWith("review:")) {
						const { quote, range, line, endLine, path, side } = anchor;
						if (caller.kind !== "person" || !quote || quote.length !== endLine - line + 1)
							throw invalid("args", "Invalid review selection", { message: messages.message("selectionGone") });
						const root = await runtime.value.host.root(
							async (c) => (await c.get(Latest, { session })).verify({ at, path, range, side, line, quote }, c),
							ctx,
							{ principal },
						);
						if (root !== found.root)
							throw invalid("args", "Review root changed", { message: messages.message("selectionGone") });
					}
					const resolved = await anchorOf(at.machine, found, anchor, ctx);
					requirePost();
					return post(
						body,
						store.add(
							{
								session,
								anchor: resolved,
								body,
								...authorOf(principal, caller),
								state: caller.kind === "person" ? "draft" : "open",
							},
							ctx,
						),
						ctx,
					);
				},
				reply: async ({ comment, body }, ctx) => {
					await deliveries.wait(session, comment, ctx);
					requirePost();
					return post(
						body,
						store.add(
							{
								session,
								parent: comment,
								body,
								...authorOf(principal, caller),
								state: caller.kind === "person" ? "draft" : "open",
							},
							ctx,
						),
						ctx,
					);
				},
				edit: async ({ comment, body }, ctx) => {
					requireEdit();
					await store.edit({ session, comment, body }, ctx);
					return null;
				},
				resolve: async ({ comment, resolved }, ctx) => {
					await deliveries.wait(session, comment, ctx);
					requireTick("configure");
					await store.setThread({ session, comment, state: resolved ? "resolved" : "open" }, ctx);
					return null;
				},
				remove: async ({ comment }, ctx) => {
					requireEdit();
					await store.remove({ session, comment }, ctx);
					return null;
				},
				retrySend: ({ comment, body }, ctx) => deliver(comment, body, ctx),
			};
		},
		{ admit: admitPresent },
	);
}

/** Recheck the displayed bytes on the server using the same opened-file API as pi.files.
 * Never send the original back to the browser for a save. Metadata alone misses same-size edits. */
async function verifyMedia(on: MachineHost, path: string, expected: string, ctx: Context) {
	const opened = await on.env.openBinaryReader(path, { noFollow: true }, ctx);
	if (!opened.ok)
		throw invalid("args", opened.error.message, {
			message: messages.message("readFailed", path),
		});
	const reader = opened.value;
	try {
		const hash = createHash("sha256");
		let offset = 0;
		while (offset <= MEDIA_BYTES_MAX) {
			const length = Math.min(1024 * 1024, MEDIA_BYTES_MAX + 1 - offset);
			const part = await reader.read(offset, length, ctx);
			if (!part.ok)
				throw invalid("args", part.error.message, {
					message: messages.message("readFailed", path),
				});
			hash.update(part.value);
			offset += part.value.length;
			if (part.value.length < length) break;
		}
		if (offset > MEDIA_BYTES_MAX || hash.digest("hex") !== expected)
			throw invalid("args", "File changed. Reopen it before commenting.", {
				message: messages.message("fileChanged"),
			});
	} finally {
		await reader.close(BACKGROUND_CONTEXT);
	}
}

/** What a call finds a repository through: the World, the keeper, the backends and the place kinds' folders sources. */
type Finding = {
	readonly things: Reference<typeof Things>;
	readonly keep: MachineKeep;
	readonly backends: ReadonlyMap<string, TableItem<VcsBackend>>;
};

/**
 * The repository holding `at`'s folder for `caller` in `session`: what the caller reaches there read now before the
 * machine is reached for anything else, the folder placed in the machine's spelling (for Read inside the session's
 * folders), then the backends asked, highest priority first (for Read, a root outside them is refused).
 */
async function foundAt(
	{ things, keep, backends }: Finding,
	session: SessionId,
	at: LocationInput,
	caller: Caller,
	ctx: Ctx,
): Promise<Found> {
	const machine: MachineId = at.machine;
	const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	const on = await reached(things, keep, session, machine, ctx);
	// For Read the folder as it resolves, refused outside; for Use as given (a missing one is in no repository).
	const folder = reach.kind === "read" ? await reachablePath(on, reach, session, at.folder, ctx) : at.folder;
	const placed = await placedFolder(on.env, folder, ctx);
	if (!placed.ok) throw noRepository(at.folder);
	const ordered = [...backends.values()].map((item) => item.value).sort((a, b) => b.priority - a.priority);
	if (ordered.length === 0)
		throw invalid("args", "vcs: no backend is installed", { message: messages.message("noBackend") });
	for (const backend of ordered) {
		const root = await backend.root(on.env, placed.value, ctx);
		if (root === undefined) continue;
		if (reach.kind === "read" && !inFolders(reach.folders, root)) throw outsideFolders(root);
		return { host: on, root };
	}
	throw noRepository(at.folder);
}

/** Machine `machine`'s host as the server reaches it in `session` now; refused when it can't. */
async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	machine: MachineId,
	context: Context,
): Promise<MachineHost> {
	let host: MachineHost | undefined;
	try {
		host = await reachMachine(things, keep, session, machine, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		throw invalid("args", `vcs: machine ${machine} can't be reached: ${String(error)}`, {
			message: messages.message("unreachable"),
		});
	}
	if (host === undefined)
		throw invalid("args", `vcs: no machine ${machine}`, { message: messages.message("unreachable") });
	return host;
}

/**
 * A new thread's anchor in repository `found` on `machine`: its lines' text read from the file on disk where the asker
 * gave none (the new side only: the old one is no file), a source anchor when no range was given.
 */
async function anchorOf(machine: MachineId, found: Found, anchor: NewAnchor, ctx: Ctx): Promise<Anchor> {
	const endLine = Math.max(anchor.line, anchor.endLine);
	const range = anchor.range ?? { from: "source", to: "source" };
	const quote = anchor.quote ?? (await linesOf(found, anchor.path, anchor.line, endLine, ctx));
	return {
		machine,
		root: found.root,
		path: anchor.path,
		side: anchor.side,
		line: anchor.line,
		endLine,
		quote,
		range,
	};
}

/** Lines `line` to `endLine` (1-based) of file `path` of repository `found` as it is on disk, at most `QUOTE_LINES_MAX`. */
async function linesOf(found: Found, path: string, line: number, endLine: number, ctx: Ctx): Promise<string[]> {
	// A repository's path: no step out of its root, never a full path.
	// machine-paths: a repository's own `/`-separated path (git's form on every system), never a machine's.
	if (path.split("/").some((part) => part === ".." || part === "") || isFullPath(path))
		throw invalid("args", `vcs: ${path} is no path in the repository`, {
			message: messages.message("invalidPath", path),
		});
	// The root is placed, so it has a system to join by.
	const text = await found.host.env.readTextFile(appendedPath(found.root, path)!, ctx);
	if (!text.ok)
		throw invalid("args", `vcs: ${path}: ${text.error.message}`, {
			message: messages.message("readFailed", path),
		});
	const lines = text.value.split("\n");
	if (line > lines.length)
		throw invalid("args", `vcs: ${path} has ${lines.length} lines; line ${line} is past its end`, {
			message: messages.message("pastEnd", path, lines.length, line),
		});
	return lines.slice(line - 1, Math.min(endLine, line - 1 + QUOTE_LINES_MAX)).map((each) => each.slice(0, 4000));
}

/** Who writes a comment, and their name now (a person's; an agent is "Agent", which the page says in its language). */
function authorOf(principal: PiRoamPrincipal, caller: Caller): { author: Caller; authorName: string } {
	return { author: caller, authorName: principal.kind === "person" ? principal.name : "" };
}

/** The refusal of a folder in no repository a backend reads. */
function noRepository(folder: string) {
	return invalid("args", `vcs: ${folder} is in no repository`, {
		message: messages.message("noRepository", folder),
	});
}

/** The denial of a caller not present in the session (or the server, which is no party there). */
const NOT_HERE: Admission<never> = deny("vcs: not present in this session", messages.message("notPresent"));

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/**
 * The admission of a person or an agent present in session `session` (a row of its own in the answers, live;
 * `session` is the caller's text, so an inherited property of the answers is no row).
 */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
