// A person's review drafts, delivered to the session's main agent (`Vcs.send`): one input by that person, placed as the
// server through the sessions plugin's `SessionControl` as the plugin's own entry kind (`ReviewComments`). The model
// reads the person's sender block, then a bounded JSON payload with one item per selection: its file, side and lines,
// the lines' text and what the person says. Who sent them is the call's principal; Send is held until the input is
// placed, so a person who may no longer send to the session's agent stops it.

import {
	type Ctx,
	forbidden,
	type Host,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SAID_MAX, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type Comment, ReviewComments, type ReviewCommentsData, type SentComment } from "./contract.ts";
import { inputFor, clip } from "./budget.ts";
import { messages } from "./messages.ts";

/** What a send needs: the server's host (the input is placed as the server), the session, the drafts, the request. */
export type SendDrafts = {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly session: SessionId;
	readonly note: string;
	readonly drafts: readonly Comment[];
	readonly requestId: string;
};

/**
 * Delivers `drafts` to session `session`'s main agent as the calling person's one message: refused for anyone but a
 * person, for a person who may not send to the session's agent (also once that changes before the input is placed),
 * and for comments the model would read past an input's bound.
 */
export async function sendDrafts(
	{ host, session, drafts, note, requestId }: SendDrafts,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const principal = ctx.principal;
	if (principal?.kind !== "person") throw forbidden("vcs: only a person sends comments");
	const data: ReviewCommentsData = { note, root: drafts[0]?.anchor.root ?? "", comments: drafts.map(sentOf) };
	const text = inputFor(drafts, note);
	if (!text) throw invalid("args", "Batch exceeds 12,000 characters. Select fewer drafts.");
	if (text.length > SAID_MAX) {
		throw invalid("args", `vcs: the comments read as ${text.length} characters; at most ${SAID_MAX}`, {
			message: messages.message("tooLong"),
		});
	}
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	const lost = new AbortController();
	const watching = new AbortController();
	try {
		const sends = (now: { readonly ticks: readonly string[] } | null) => now?.ticks.includes("send") === true;
		if (!sends(await until(access.answer, (now) => now !== undefined, ctx))) throw mayNotSend();
		// Send withdrawn while the session's worker gets ready stops the send.
		const stop = () => {
			if (!watching.signal.aborted) lost.abort();
		};
		void until(access.answer, (now) => !sends(now), withAbortSignal(watching.signal, ctx)).then(stop, stop);
		await host.root(
			async (root) =>
				(await root.get(SessionControl, { session })).send(
					{
						text,
						author: { kind: "person", person: principal.person, name: principal.name },
						entry: { kind: ReviewComments.kind, data },
						requestId: `local.code-threads:${requestId}`,
						whenBusy: "followUp",
					},
					root,
				),
			withAbortSignal(lost.signal, ctx),
		);
	} catch (error) {
		if (lost.signal.aborted) throw mayNotSend();
		throw error;
	} finally {
		watching.abort();
		access.release();
	}
}

/** A draft as the agent reads it. */
function sentOf({ comment, parent, anchor, body }: Comment): SentComment {
	const sent: SentComment = {
		comment,
		path: `${anchor.root}/${anchor.path}`,
		side: anchor.side,
		line: anchor.line,
		endLine: anchor.endLine,
		quote: parent ? [] : [clip(anchor.quote.join("\n"), 480)],
		body,
	};
	return parent === "" ? sent : { ...sent, reply: true };
}

/** The refusal of a person who may not send to the session's agent. */
function mayNotSend() {
	return forbidden("vcs: you may not send to this session's agent", { message: messages.message("mayNotSend") });
}
