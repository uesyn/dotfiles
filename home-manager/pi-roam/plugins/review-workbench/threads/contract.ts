// Threads owns the review contract. Repository queries use the standard VCS wire schemas.

import {
	agentKind,
	arr,
	type Brand,
	bool,
	Caller,
	EpochMs,
	FolderPath,
	int,
	listOf,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { ChangedFiles, FilePatch, RepoPath, StackRead, VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import { MEDIA_BYTES_MAX, REGION_SCALE } from "../review-sdk/media.ts";
import { persisted } from "./legacy.ts";
import { vcsPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

// Keep existing imports for consumers of this plugin's public contract.
export {
	ChangedFile,
	ChangedFiles,
	FILES_MAX,
	FilePatch,
	FileStatus,
	NEW_FOLDER_FILES,
	NewFolder,
	PATCH_MAX,
	RepoPath,
	Revision,
	RevisionId,
	STACK_MAX,
	Stack,
	StackRead,
	VcsRange,
} from "@earendil-works/pi-roam/v1/vcs";

/** A comment's id, the plugin's own. */
export const CommentId = str<CommentId>({ min: 1, max: 64, pattern: "^[0-9a-f-]+$" });

/** A comment's id (see `CommentId`). */
export type CommentId = Brand<string, "local.threads.comment">;

/** The side of a diff a comment is on: the old text (removed lines and context) or the new one (added and context). */
export const Side = oneOf("old", "new");

/** The side of a diff (see `Side`). */
export type Side = Static<typeof Side>;

/** The most lines a comment quotes: its anchor's text, which finds it again. */
export const QUOTE_LINES_MAX = 50;

/** The most characters a comment says. */
export const COMMENT_MAX = 8000;

/** What a comment says: one to `COMMENT_MAX` characters. */
export const CommentBody = str({ min: 1, max: COMMENT_MAX });

// Page-local coordinates in ten-thousandths. Keep pixels out of the live comments list.
export { MEDIA_BYTES_MAX, REGION_SCALE };
const edge = int({ min: 0, max: REGION_SCALE });
export const Region = obj({
	page: int({ min: 1, max: 1000000 }),
	left: edge,
	top: edge,
	right: edge,
	bottom: edge,
	hash: str({ pattern: "^[0-9a-f]{64}$", max: 64 }),
});
export type Region = Static<typeof Region>;
export const SNAPSHOT_MAX = 800000;
export const Snapshot = str({ min: 4, max: SNAPSHOT_MAX, pattern: "^/9j/[A-Za-z0-9+/]*={0,2}$" });

// AnchorV1 is the original JSON shape. Keep its constraints independent of future VCS updates;
// in particular, source threads use "source" rather than a revision from a stack.
// An optional region is additive; for these threads both line fields hold the page number.
const storedRevision = str({ min: 1, max: 200 });

/**
 * Where a comment is: a file of a repository on a machine, lines `line` to `endLine` (1-based, both included) of its
 * `side`, and their text (`quote`, as the commenter saw them: what finds the comment again when the lines moved), on
 * the range it was made on.
 */
const anchorFields = {
	machine: MachineId,
	root: FolderPath,
	path: str({ min: 1, max: 4096 }),
	side: Side,
	line: int({ min: 1 }),
	endLine: int({ min: 1 }),
	quote: arr(str({ max: 4000 }), { max: QUOTE_LINES_MAX }),
	range: obj({ from: storedRevision, to: storedRevision }),
};
export const AnchorV1 = obj(anchorFields);
export const Anchor = obj({ ...anchorFields, region: opt(Region) });

/** Where a comment is (see `Anchor`). */
export type Anchor = Static<typeof Anchor>;

/**
 * Where a comment stands: a person's `draft` (theirs until Send delivers it to the agent), `open` (sent, or the
 * agent's), `resolved`.
 */
export const CommentState = oneOf("draft", "open", "resolved");

/** Where a comment stands (see `CommentState`). */
export type CommentState = Static<typeof CommentState>;

/**
 * One comment of a session's review: its id, the comment it answers (`""`: none, it starts a thread; a reply shares
 * its thread's anchor), its anchor, what it says, who wrote it (and their name then), when, and its state.
 */
export const Comment = obj({
	comment: CommentId,
	parent: str({ max: 64 }),
	anchor: Anchor,
	body: str(),
	author: Caller,
	authorName: str({ max: 200 }),
	at: EpochMs,
	state: CommentState,
});

/** One comment of a session's review (see `Comment`). */
export type Comment = Static<typeof Comment>;

/**
 * A new thread's anchor as a person or an agent asks for it: its lines' place and text, on a range. Without `quote` the
 * server reads the lines of the new side from the file on disk (an agent's comment on the code as it is); without
 * `range`, it refers to the source rather than a specific diff.
 */
export const NewAnchor = obj({
	path: RepoPath,
	side: Side,
	line: int({ min: 1 }),
	endLine: int({ min: 1 }),
	quote: opt(arr(str({ max: 4000 }), { min: 1, max: QUOTE_LINES_MAX })),
	range: opt(VcsRange),
});

/** A new thread's anchor (see `NewAnchor`). */
export type NewAnchor = Static<typeof NewAnchor>;

/**
 * A session's review, for a person or an agent present in the session: `comments`, sent comments plus the reader’s own drafts,
 * oldest first (whole: a review holds tens); a repository's stack, a range's files and a file's patch, read anew on the
 * machine at each call where the caller may use it (the machine rule: Use for a person, Work for an agent); writes of
 * comments. `at` is where the review looks (a conversation's location as typed: the server places it, finds the
 * repository holding it and answers its root).
 */
export const Vcs = vcsPlugin.remote("review", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	// A present caller's admission carries no data.
	admission: obj({}),
	state: { comments: listOf(Comment) },
	methods: {
		/** One bounded page, newest first: the agents' read (a page follows `comments`). */
		list: method(
			obj({
				thread: opt(CommentId),
				all: opt(bool()),
				offset: opt(int({ min: 0 })),
				bodyOffset: opt(int({ min: 0, max: 8000 })),
			}),
			obj({ page: arr(Comment, { max: 8 }), more: bool() }),
		),
		/** The repository holding `at`'s folder, as its backend reads it now; `none` outside any. */
		stack: method(obj({ at: LocationInput }), StackRead),
		/** The files `range` of `at`'s repository changed (`folder`: those under that folder alone). */
		files: method(obj({ at: LocationInput, range: VcsRange, folder: opt(RepoPath) }), ChangedFiles),
		/**
		 * File `path`'s patch for `range` (`previous`: its path before a rename or copy, as `files` answered it; `full`:
		 * every line of the file as context).
		 */
		patch: method(
			obj({ at: LocationInput, range: VcsRange, path: RepoPath, previous: opt(RepoPath), full: opt(bool()) }),
			FilePatch,
		),
		/**
		 * A new thread on `anchor` in `at`'s repository: a person's starts as a draft, an agent's open. Answers its id.
		 */
		source: method(
			obj({
				machine: MachineId,
				root: FolderPath,
				anchor: NewAnchor,
				body: CommentBody,
				selection: opt(obj({ region: Region, data: Snapshot })),
			}),
			obj({ comment: CommentId }),
		),
		preview: method(obj({ thread: CommentId }), obj({ data: Snapshot })),
		region: method(obj({ thread: CommentId }), obj({ data: Snapshot })),
		comment: method(obj({ at: LocationInput, anchor: NewAnchor, body: CommentBody }), obj({ comment: CommentId })),
		/** A reply to comment `comment`'s thread, on its anchor: a draft or open as `comment` would be. */
		reply: method(obj({ comment: CommentId, body: CommentBody }), obj({ comment: CommentId })),
		/** Changes what the caller's own comment `comment` says. */
		edit: method(obj({ comment: CommentId, body: CommentBody })),
		/** Resolves comment `comment`'s thread (`resolved: false`: opens it again). Drafts stay drafts. */
		resolve: method(obj({ comment: CommentId, resolved: bool() })),
		/** Removes the caller's own comment `comment` (with its replies when it starts a thread). */
		remove: method(obj({ comment: CommentId })),
		/**
		 * Delivers selected drafts of the calling person to the session's main agent as their one message, each quoting its lines;
		 * they are open from then on. Omit `requestId` for a stable key derived from the drafts and note. Answers how many went.
		 */
		send: method(
			obj({
				requestId: opt(str({ min: 1, max: 100 })),
				ids: arr(CommentId, { min: 1, max: 16 }),
				note: opt(str({ max: 1000 })),
			}),
			obj({ sent: int({ min: 0 }) }),
		),
	},
});

/** A comment as the agent reads it in a person's sent comments: its place, its lines' text, what it says. */
export type SentComment = {
	readonly comment: CommentId;
	readonly path: string;
	readonly side: Side;
	readonly line: number;
	readonly endLine: number;
	readonly quote: string[];
	readonly body: string;
	readonly reply?: true;
	readonly page?: number;
};

/**
 * A person's review comments in the transcript (`send`): the repository's root and the comments. Placed as an input by
 * the person who sent them; the main agent reads it as their message.
 */
export type ReviewCommentsData = {
	readonly root: string;
	readonly note: string;
	// Mutable: an entry's data is a `JsonValue`, whose arrays are.
	readonly comments: SentComment[];
};

/** A person's review comments in a session's transcript (see `ReviewCommentsData`). */
export const ReviewComments = persisted.entry<ReviewCommentsData>("comments");

/** The review tools' switches, in the order Settings shows them: each the last part of its tool's name. */
export const REVIEW_SWITCHES = ["comments", "comment", "reply", "resolve", "region"] as const;

/**
 * The persisted review permissions: one switch per tool, seeded in Pi with every tool on; Use gives the agents those
 * switched on (`toolSwitches`).
 */
export const ReviewToolsKind = persisted.thing("tools", toolSwitches(REVIEW_SWITCHES, "Threads tools"));

/** The review API has a new namespace but still checks the original tool switches. */
export const REVIEW_TOOL_ID = vcsPlugin.id("tools");
export const REVIEW_TOOLS = agentKind(REVIEW_TOOL_ID);
