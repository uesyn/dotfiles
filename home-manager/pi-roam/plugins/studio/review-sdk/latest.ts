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
export const REVIEW_BYTES_MAX = 300 * 1024 * 1024;
export const REVIEW_WARNING_BYTES = 10 * 1024 * 1024;
// Unified diff body, including one sign per line. Not the RPC packet size.
export const REVIEW_PAGE_BYTES = 500_000;
export const REVIEW_PAGE_LINES = 20_000;
export const Content = union([
	obj({ kind: lit("file"), text: str({ max: REVIEW_PAGE_BYTES }), executable: bool() }),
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
const snapshot = {
	status: union([FileStatus, lit("untracked"), lit("noDiff")]),
	generation: int(),
	stamp: opt(id),
	overLimit: opt(bool()),
	state: oneOf("new", "again", "unknown", "reviewed"),
};
const row = obj({
	path: RepoPath,
	...snapshot,
	stage: opt(oneOf("staged", "partial", "indexOnly", "conflict")),
	index: opt(obj(snapshot)),
});
const listing = obj({ root: FolderPath, epoch: id, base: id, head: id, partial: bool(), conflicts: int({ min: 0 }), rows: arr(row) });
// Omit context for contiguous reads (including thread verification). An empty
// expansion list asks for just Git changes and their surrounding context.
export const REVIEW_EXPANSIONS_MAX = 1024;
const expansion = obj({ id: int({ min: 1 }), up: int({ min: 0 }), down: int({ min: 0 }) });
// A fragment advances both source lines by the same number of Unicode code points.
const cursor = obj({ line: int({ min: 1 }), column: int({ min: 0 }), context: opt(arr(expansion, { max: REVIEW_EXPANSIONS_MAX })) });
const gap = obj({ at: int({ min: 0 }), id: int({ min: 1 }), count: int({ min: 1 }) });
export type ReviewCursor = Static<typeof cursor>;
const preview = obj({
	before: Content, current: Content, display: id, stamp: id,
	oldStart: int({ min: 1 }), newStart: int({ min: 1 }), ops: str({ max: REVIEW_PAGE_LINES, pattern: "^[=+!-]*$" }),
	gaps: arr(gap), size: int(), total: int(), next: opt(cursor), etag: id, unchanged: bool(),
});
const at = { at: LocationInput };
const selection = { ...at, comparison: opt(Comparison) };
const file = { path: RepoPath, expected: int({ min: 0 }) };
const target = { ...selection, epoch: id, ...file };
// Bound the work per call and report progress between batches.
export const REVIEW_BATCH_SIZE = 16;
const listed = obj({ ...file, stamp: id });
export type ListedFile = Static<typeof listed>;
export type LatestList = Static<typeof listing>;
export type LatestRow = Static<typeof row>;
export type LatestView = Static<typeof preview>;
export const Latest = plugin("uesyn.changes").remote("latest-review", {
	version: 12,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: int() },
	methods: {
		scan: method(obj(selection), listing),
		history: method(obj(at), arr(obj({ id, title: str() }))),
		open: method(obj({ ...target, view: id, cursor: opt(cursor), ifNoneMatch: opt(id) }), preview),
		confirm: method(obj({ ...target, display: id })),
		markListed: method(obj({ ...target, stamp: id })),
		markBatch: method(
			obj({ ...selection, epoch: id, rows: arr(listed, { min: 1, max: REVIEW_BATCH_SIZE }) }),
			int({ min: 0, max: REVIEW_BATCH_SIZE }),
		),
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
