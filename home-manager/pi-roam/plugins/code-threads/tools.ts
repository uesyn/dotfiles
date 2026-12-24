import { clip } from "./budget.ts";
// The agents' review tools, behind code mode in the namespace `local__code_threads__tools`: the session's comments, a new comment on lines
// of a file, a reply, a resolve. Each call holds `Vcs { session }` as the session's worker, so the server checks the
// machine rule (Work) where the call reaches a machine.

import {
	agentTool,
	arr,
	bool,
	type Context,
	described,
	int,
	lit,
	invalid,
	obj,
	opt,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Comment, CommentBody, CommentId, Region, RepoPath, ReviewToolsKind, Side, Vcs } from "./contract.ts";

/** Where a conversation works now (`OpenHarness.location`); none when it works nowhere. */
export type LocationOf = (conversation: ConversationId, context: Context) => Promise<Location | undefined>;

/** The tools for session `session`'s agents; `locationOf` finds the repository a new comment is in. */
export function reviewTools(session: SessionId, locationOf: LocationOf): readonly CodeModeTool[] {
	return [
		commentsTool(session),
		commentTool(session, locationOf),
		replyTool(session),
		resolveTool(session),
		regionTool(session),
	];
}

/** A comment as the tools answer it (see `toolComment`). */
const ToolComment = obj({
	comment: CommentId,
	thread: opt(CommentId),
	path: str(),
	region: opt(Region),
	side: Side,
	line: int(),
	endLine: int(),
	quote: str(),
	body: str(),
	author: str(),
	state: str(),
});

/** What a new comment or a reply answers: its id. */
const Made = obj({ comment: CommentId });

/** `local__code_threads__tools__comments`: the session's comments, the open ones by default. */
function commentsTool(session: SessionId) {
	return defineTool({
		name: agentTool(ReviewToolsKind.name, "comments"),
		description:
			"Newest first. Without thread: 8 open thread previews, all includes resolved. With thread: 4 messages. offset counts messages. more indicates another page. For a clipped thread message use bodyOffset in steps of 1200.",
		parameters: obj({
			all: opt(bool()),
			thread: opt(CommentId),
			offset: opt(int({ min: 0 })),
			bodyOffset: opt(int({ min: 0, max: 8000 })),
		}),
		structuredOutputSchema: obj({ comments: arr(ToolComment), more: bool() }),
		execute: async (args, _api, context) => {
			const { page, more } = await chord(async (ctx) => (await ctx.get(Vcs, { session })).list(args, ctx), context);
			return answered({ comments: page.map((r) => toolComment(r)), more });
		},
	});
}

/** A comment as the tools answer it. */
function toolComment({ comment, parent, anchor, body, author, authorName, state }: Comment) {
	return {
		comment,
		// A reply's parent is its thread's start, a comment's id.
		...(parent === "" ? {} : { thread: parent as CommentId }),
		path: clip(`${anchor.root}/${anchor.path}`, 300),
		...(anchor.region ? { region: anchor.region } : {}),
		side: anchor.side,
		line: anchor.line,
		endLine: anchor.endLine,
		quote: anchor.quote.join("\n"),
		body,
		author: author.kind === "person" ? authorName : "agent",
		state,
	};
}

/** `local__code_threads__tools__comment`: a new comment on lines of a file, in the repository the calling conversation works in. */
function commentTool(session: SessionId, locationOf: LocationOf) {
	return defineTool({
		name: agentTool(ReviewToolsKind.name, "comment"),
		description:
			"Leave an inline Code Threads comment, on lines `line` to `endLine` (1-based, both " +
			"included; `endLine` defaults to `line`) of file `path` (relative to the repository's root) as it is on disk " +
			"now: the diff's new side (a comment on the old side is a person's, from the pane). Point at code worth a " +
			"person's attention: a risk, a question, an explanation of a change. Refused when the line is past the file's end. Answers { comment }.",
		parameters: obj({
			path: described(RepoPath, "The file, relative to the repository's root."),
			line: described(int({ min: 1 }), "The first line."),
			endLine: opt(described(int({ min: 1 }), "The last line (defaults to `line`).")),
			body: described(CommentBody, "What you say: Markdown."),
		}),
		structuredOutputSchema: Made,
		execute: async ({ path, line, endLine, body }, api, context) => {
			const location = await locationOf(api.conversationId, context);
			if (location === undefined)
				throw invalid("args", "vcs: this conversation works in no folder, so it has no repository to comment on");
			const made = await chord(
				async (ctx) =>
					(await ctx.get(Vcs, { session })).comment(
						{ at: location, anchor: { path, side: "new", line, endLine: endLine ?? line }, body },
						ctx,
					),
				context,
			);
			return answered(made);
		},
	});
}

/** `local__code_threads__tools__reply`: a reply in a comment's thread. */
function replyTool(session: SessionId) {
	return defineTool({
		name: agentTool(ReviewToolsKind.name, "reply"),
		description: "Reply in the thread of comment `comment` (any comment of it). Answers { comment }.",
		parameters: obj({
			comment: described(CommentId, "A comment of the thread, from local__code_threads__tools__comments."),
			body: described(CommentBody, "What you say: Markdown."),
		}),
		structuredOutputSchema: Made,
		execute: async ({ comment, body }, _api, context) => {
			const made = await chord(async (ctx) => (await ctx.get(Vcs, { session })).reply({ comment, body }, ctx), context);
			return answered(made);
		},
	});
}

/** `local__code_threads__tools__resolve`: resolves a thread, or opens it again. */
function resolveTool(session: SessionId) {
	return defineTool({
		name: agentTool(ReviewToolsKind.name, "resolve"),
		description:
			"Resolve the thread of comment `comment` once it is dealt with (`resolved: false` opens it again). " +
			"Answers {}.",
		parameters: obj({
			comment: described(CommentId, "A comment of the thread, from local__code_threads__tools__comments."),
			resolved: opt(described(bool(), "false opens the thread again; leave out to resolve.")),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ comment, resolved }, _api, context) => {
			await chord(
				async (ctx) => (await ctx.get(Vcs, { session })).resolve({ comment, resolved: resolved !== false }, ctx),
				context,
			);
			return answered({});
		},
	});
}

// Same image result shape as pi.canvas: usable directly and through code mode's image().
function regionTool(session: SessionId) {
	return defineTool({
		name: agentTool(ReviewToolsKind.name, "region"),
		description:
			"Read a sent image/PDF crop by thread ID. In code mode use image((await tools.local__code_threads__tools__region({thread})).image).",
		parameters: obj({ thread: CommentId }),
		structuredOutputSchema: obj({ image: obj({ type: lit("image"), mimeType: lit("image/jpeg"), data: str() }) }),
		replay: "safe",
		execute: async ({ thread }, _api, context) => {
			const { data } = await chord(async (ctx) => (await ctx.get(Vcs, { session })).region({ thread }, ctx), context);
			const image = { type: "image", mimeType: "image/jpeg", data } as const;
			return { output: [image], structuredOutput: { image } };
		},
	});
}
