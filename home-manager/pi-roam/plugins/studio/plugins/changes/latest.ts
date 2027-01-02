import { pathBelow, type Context, type Reference } from "@earendil-works/pi-roam/v1";
import { placedFolder } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { storageId, type Version } from "./version.ts";
import { isCommit, type Comparison } from "../../review-sdk/latest.ts";
import { reviewCall } from "./machine.ts";
import type { Personal, ReviewOwner } from "./personal.ts";

// Request-local server inputs only. Recheck the grant and the worktree after
// machine I/O, before publishing. Do not retain a connection between calls.
type Access = {
	owner: ReviewOwner;
	store: Reference<typeof Personal>;
	on: MachineHost;
	root: string;
	check: () => Promise<void>;
};

// Only use canonical machine spellings as storage keys, including when a
// session was opened through a symlink. Reject a folder outside its Git root.
async function placedOwner({ owner, on, root }: Access, ctx: Context) {
	const folder = await placedFolder(on.env, owner.folder, ctx);
	if (!folder.ok || !pathBelow(root, folder.value)) return;
	return { ...owner, folder: folder.value };
}

// Git paths are relative, so the leading slash cannot collide with a real
// filename. Keep existing Latest keys and clear both targets on epoch reset.
export function markKey(path: string, comparison: Comparison) {
	return comparison === "staged" ? `/index/${path}` : path;
}

// Retain the existing worktree key for Latest/Staged. Commit records use
// independent scopes under the same session/person cleanup indexes.
export function targetOwner(owner: ReviewOwner, comparison: Comparison) {
	return isCommit(comparison) ? { ...owner, commit: comparison } : owner;
}
export async function latestRange(access: Access, ctx: Context, comparison: Comparison = "latest") {
	const { store, on, root, check } = access;
	const placed = await placedOwner(access, ctx);
	if (!placed) return;
	const owner = targetOwner(placed, comparison);
	const previous = await store.lookup({ owner }, ctx);
	const result = await reviewCall(
		on,
		root,
		{ kind: "latest", folder: owner.folder, comparison, observe: true },
		ctx,
	);
	await check();
	// A late scan cannot move a newer HEAD binding backwards.
	const range = await store.select({ owner, base: result.base, expected: previous?.range.epoch }, ctx);
	if (!range || range.base !== result.base) return;
	const current = await store.read({ owner }, ctx);
	if (current?.range.epoch !== range.epoch) return;
	const marks = new Map(current.marks.map((m) => [m.path, m]));
	return {
		range,
		head: result.head,
		partial: !!result.partial,
		conflicts: result.conflicts ?? 0,
		files: result.files.map((file) => ({
			...file,
			mark: marks.get(markKey(file.path, file.stage === "indexOnly" ? "staged" : comparison)),
			indexMark: file.index && marks.get(markKey(file.path, "staged")),
		})),
	};
}

export const stamp = (v: Version, comparison: Comparison, conflict = false) =>
	(conflict ? "review:conflict:" : isCommit(comparison) ? "review:commit:" : comparison === "staged" ? "review:index:" : "review:") +
	storageId(JSON.stringify(v.kind === "deleted" ? null : [v.digest, v.executable]));

// A list row or a display ticket pins the expected stamp. Persist only the
// version freshly read from the machine, never client-supplied content.
export async function confirmLatest(
	access: Access,
	target: {
		epoch: string;
		path: string;
		expected: number;
		stamp: string;
		comparison: Comparison;
	},
	ctx: Context,
) {
	const { store, on, root, check } = access;
	const placed = await placedOwner(access, ctx);
	if (!placed) return false;
	const owner = targetOwner(placed, target.comparison);
	const current = await store.lookup({ owner }, ctx);
	if (current?.range.epoch !== target.epoch) return false;
	const { version } = await reviewCall(
		on,
		root,
		{
			kind: "latest",
			folder: owner.folder,
			base: current.range.base,
			comparison: target.comparison,
			path: target.path,
			digestOnly: true,
		},
		ctx,
	);
	if (!version || stamp(version, target.comparison) !== target.stamp) return false;
	await check();
	return store.mark(
		{
			owner,
			epoch: target.epoch,
			expected: target.expected,
			path: markKey(target.path, target.comparison),
			version,
		},
		ctx,
	);
}
