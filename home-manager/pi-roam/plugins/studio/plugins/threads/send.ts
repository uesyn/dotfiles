// A session's review drafts, delivered to the session's main agent (`Vcs.send`): one input by that person, placed as the
// server through the sessions plugin's `SessionControl` as the plugin's own entry kind (`ReviewComments`). The model
// reads the person's sender block, then a bounded JSON payload with one item per selection: its file, side and lines,
// the lines' text and what the person says. Who sent them is the call's principal; Send is held until the input is
// placed, so a person who may no longer send to the session's agent stops it.

import { createHash } from "node:crypto";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	sleep,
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
import { type Comment, type CommentId, ReviewComments, type ReviewCommentsData, type SentComment } from "./contract.ts";
import { inputFor, clip } from "./budget.ts";
import { messages } from "./messages.ts";

/** One barrier per batch, shared by all Vcs callers on this server. Readers wait for the
 * publication attempt, then go through the normal store checks even if delivery failed. */
export class Deliveries {
	readonly #clearing = new Set<SessionId>();
	readonly #pending = new Map<string, Promise<void>>();

	// Retain only a note digest for accepted inputs whose publication exhausted all retries.
	readonly #unpublished = new Map<string, string>();

	assertIdle(session: SessionId, id: CommentId) {
		const key = `${session}:${id}`;
		if (this.#pending.has(key))
			throw invalid("args", "A selected draft is already being sent.", {
				message: messages.message("draftPending"),
			});
		if (this.#unpublished.has(key))
			throw invalid("args", "Already delivered. Retry Send to publish before editing.", {
				message: messages.message("retryBeforeEdit"),
			});
	}

	// Only forget accepted inputs once their drafts have actually been cleared.
	async clear(session: SessionId, remove: () => Promise<null>) {
		this.assertNotClearing(session);
		const prefix = `${session}:`;
		for (const key of this.#pending.keys()) {
			if (key.startsWith(prefix))
				throw invalid("args", "A draft is being sent in this session.", {
					message: messages.message("sessionPending"),
				});
		}
		this.#clearing.add(session);
		try {
			await remove();
			for (const key of this.#unpublished.keys()) if (key.startsWith(prefix)) this.#unpublished.delete(key);
			return null;
		} finally {
			this.#clearing.delete(session);
		}
	}

	private assertNotClearing(session: SessionId) {
		if (this.#clearing.has(session))
			throw invalid("args", "This session's comments are being cleared.", {
				message: messages.message("clearing"),
			});
	}

	wait(session: SessionId, id: CommentId, ctx: Context) {
		const done = this.#pending.get(`${session}:${id}`);
		return done && awaitWithContext(done, ctx);
	}

	async send(
		session: SessionId,
		ids: readonly CommentId[],
		deliver: (publishOnly: boolean) => Promise<void>,
		publish: () => Promise<void>,
		note = "",
	) {
		this.assertNotClearing(session);
		const keys = ids.map((id) => `${session}:${id}`);
		if (keys.some((key) => this.#pending.has(key)))
			throw invalid("args", "A selected draft is already being sent.", {
				message: messages.message("draftPending"),
			});
		const publishOnly = keys.some((key) => this.#unpublished.has(key));
		const digest = createHash("sha256").update(note).digest("hex");
		if (
			publishOnly &&
			keys.some((key) => !this.#unpublished.has(key) || (note && this.#unpublished.get(key) !== digest))
		)
			throw invalid("args", "Already delivered. Retry the delivered drafts separately without new instructions.", {
				message: messages.message("retrySeparately"),
			});
		const { promise, resolve } = Promise.withResolvers<void>();
		for (const key of keys) this.#pending.set(key, promise);
		try {
			// Revalidate access and draft state even on a publication-only retry.
			await deliver(publishOnly);
			if (!publishOnly) for (const key of keys) this.#unpublished.set(key, digest);
			// Only retry the idempotent store write. Never enqueue a second agent input.
			for (let attempt = 0; ; attempt++) {
				try {
					await publish();
					for (const key of keys) this.#unpublished.delete(key);
					return;
				} catch (error) {
					if (attempt >= 2)
						throw invalid(
							"args",
							`Delivered to agent but failed to publish drafts. Retry Send on these drafts to publish only: ${String(error)}`,
							{ message: messages.message("publishFailed") },
						);
					await sleep(50 * (attempt + 1), BACKGROUND_CONTEXT);
				}
			}
		} finally {
			for (const key of keys) this.#pending.delete(key);
			resolve();
		}
	}
}

// A reopened sheet or a server restart must not turn a retry into a new agent input.
// The store returns drafts in creation order. Anchors and snapshots are immutable.
export function reviewKey(drafts: readonly Comment[], note: string) {
	return createHash("sha256")
		.update(JSON.stringify([drafts.map(({ comment, body }) => [comment, body]), note]))
		.digest("hex");
}

/** What a send needs: the server's host (the input is placed as the server), the session, the drafts, the request. */
export type SendDrafts = {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly session: SessionId;
	readonly note: string;
	readonly drafts: readonly Comment[];
	readonly requestId?: string;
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
	if (principal?.kind !== "person")
		throw forbidden("vcs: only a person sends comments", {
			message: messages.message("peopleSend"),
		});
	const data: ReviewCommentsData = { note, root: drafts[0]?.anchor.root ?? "", comments: drafts.map(sentOf) };
	const text = inputFor(drafts, note);
	if (!text)
		throw invalid("args", "Batch exceeds 12,000 characters. Select fewer drafts.", {
			message: messages.message("batchTooLong"),
		});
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
						requestId: `uesyn.threads:${requestId ?? reviewKey(drafts, note)}`,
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
		...(anchor.region ? { page: anchor.region.page } : {}),
		line: anchor.line,
		endLine: anchor.endLine,
		quote: parent || (anchor.region && !anchor.quote[0]) ? [] : [clip(anchor.quote.join("\n"), 480)],
		body,
	};
	return parent === "" ? sent : { ...sent, reply: true };
}

/** The refusal of a person who may not send to the session's agent. */
function mayNotSend() {
	return forbidden("vcs: you may not send to this session's agent", { message: messages.message("mayNotSend") });
}
