import { pathBelow, type Context, type Reference } from "@earendil-works/pi-roam/v1";
import { placedFolder } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { isDeepStrictEqual } from "node:util";
import { snapshotVersion, type Version } from "./version.ts";
import { machineCall } from "./machine.ts";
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

type ChangeBase = { expected: string; base: string };
export async function latestRange(access: Access, ctx: Context, change?: ChangeBase) {
	const { store, on, root, check } = access;
	const owner = await placedOwner(access, ctx);
	if (!owner) return;
	const previous = await store.read({ owner }, ctx);
	if (change && change.expected !== previous?.range.epoch) return;
	const base = change?.base ?? previous?.range.base;
	const result = await machineCall(on, root, "", { kind: "latest", folder: owner.folder, base, observe: true }, ctx);
	if (change && result.partial) return;
	await check();
	// An ordinary refresh must never initialize a replacement for a range
	// that was reset or removed while Git was running.
	const range = await store.select({ owner, base: result.base, expected: previous?.range.epoch }, ctx);
	if (!range || range.base !== result.base) return;
	const current = await store.read({ owner }, ctx);
	if (current?.range.epoch !== range.epoch) return;
	const marks = new Map(current.marks.map((m) => [m.path, m]));
	return {
		range,
		head: result.head,
		partial: !!result.partial,
		files: result.files.map((file) => ({ ...file, mark: marks.get(file.path) })),
	};
}

// The display ticket, including the digest, is supplied by the server, not
// by a client resending text. A vanished diff is not a confirmable deletion.
export async function confirmLatest(
	access: Access,
	ticket: {
		epoch: string;
		path: string;
		expected: number;
		version: Version;
	},
	ctx: Context,
) {
	const { store, on, root, check } = access;
	const owner = await placedOwner(access, ctx);
	if (!owner) return false;
	const current = await store.read({ owner }, ctx);
	if (current?.range.epoch !== ticket.epoch) return false;
	const { preview } = await machineCall(
		on,
		root,
		"",
		{
			kind: "latest",
			folder: owner.folder,
			base: current.range.base,
			path: ticket.path,
		},
		ctx,
	);
	if (!preview || !isDeepStrictEqual(snapshotVersion(preview.current), ticket.version)) return false;
	await check();
	return store.mark(
		{ owner, epoch: ticket.epoch, expected: ticket.expected, path: ticket.path, version: ticket.version },
		ctx,
	);
}
