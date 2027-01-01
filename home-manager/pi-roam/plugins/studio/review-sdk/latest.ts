import {
	arr,
	bool,
	FolderPath,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	plugin,
	Server,
	SessionId,
	str,
	type Static,
	union,
} from "@earendil-works/pi-roam/v1";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { FileStatus, RepoPath, Side, VcsRange } from "@earendil-works/pi-roam/v1/vcs";
export const Content = union([
	obj({ kind: lit("file"), text: str({ max: 256 * 1024 }), executable: bool() }),
	obj({ kind: lit("deleted") }),
]);
export type Content = Static<typeof Content>;
const id = str({ min: 1, max: 128 });
// A commit target is a full object ID, never a revision expression or range.
export const Working = oneOf("latest", "tracked", "staged");
export type Working = Static<typeof Working>;
const oid = "^(?:[0-9a-f]{40}|[0-9a-f]{64})$";
export const Comparison = union([Working, str({ pattern: oid, max: 64 })]);
const commitId = new RegExp(oid);
export const isCommit = (target: string) => commitId.test(target);
export type Comparison = Static<typeof Comparison>;
const row = obj({
	path: RepoPath,
	status: union([FileStatus, lit("untracked")]),
	generation: int(),
	stamp: opt(id),
	state: oneOf("new", "again", "unknown", "reviewed"),
});
const listing = obj({ root: FolderPath, epoch: id, base: id, head: id, partial: bool(), rows: arr(row) });
const preview = obj({ before: Content, current: Content, display: id, stamp: id });
const at = { at: LocationInput };
const selection = { ...at, comparison: opt(Comparison) };
const target = { ...selection, epoch: id, path: RepoPath, expected: int({ min: 0 }) };
export type LatestList = Static<typeof listing>;
export type LatestRow = Static<typeof row>;
export type LatestView = Static<typeof preview>;
export const Latest = plugin("uesyn.changes").remote("latest-review", {
	version: 5,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: int() },
	methods: {
		scan: method(obj(selection), listing),
		history: method(obj(at), arr(obj({ id, title: str() }))),
		open: method(obj({ ...target, view: id }), preview),
		confirm: method(obj({ ...target, display: id })),
		undo: method(obj(target)),
		verify: method(
			obj({
				...at,
				path: RepoPath,
				range: VcsRange,
				side: Side,
				line: int({ min: 1 }),
				quote: arr(str({ max: 4000 }), { min: 1, max: 256 }),
			}),
			FolderPath,
		),
	},
});
