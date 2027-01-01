// One person’s comment per session input. The existing store tag "draft" is only
// a delivery barrier: the agent must not read the row before acceptance.
import { createHash } from "node:crypto";
import {
	appendedPath,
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

/** One barrier per comment, shared by all Vcs callers on this server. Readers wait for the
 * publication attempt, then go through the normal store checks even if delivery failed. */
export class Deliveries {
	readonly #clearing = new Set<SessionId>();
	readonly #pending = new Map<string, Promise<void>>();

	// Accepted inputs whose publication exhausted all retries.
	readonly #unpublished = new Set<string>();

	assertIdle(session: SessionId, id: CommentId) {
		const key = `${session}:${id}`;
		if (this.#pending.has(key))
			throw invalid("args", "A comment is already being sent.", {
				message: messages.message("draftPending"),
			});
		if (this.#unpublished.has(key))
			throw invalid("args", "Already delivered. Retry Send to publish before editing.", {
				message: messages.message("retryBeforeEdit"),
			});
	}

	// Only forget accepted inputs once their rows have actually been cleared.
	async clear(session: SessionId, remove: () => Promise<null>) {
		this.assertNotClearing(session);
		const prefix = `${session}:`;
		for (const key of this.#pending.keys()) {
			if (key.startsWith(prefix))
				throw invalid("args", "A comment is being sent in this session.", {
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
		id: CommentId,
		deliver: (publishOnly: boolean) => Promise<void>,
		publish: () => Promise<void>,
	) {
		this.assertNotClearing(session);
		const key = `${session}:${id}`;
		if (this.#pending.has(key))
			throw invalid("args", "A comment is already being sent.", { message: messages.message("draftPending") });
		const publishOnly = this.#unpublished.has(key);
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#pending.set(key, promise);
		try {
			// Revalidate access and pending state even on a publication-only retry.
			await deliver(publishOnly);
			this.#unpublished.add(key);
			// Only retry the idempotent store write. Never enqueue a second agent input.
			for (let attempt = 0; ; attempt++) {
				try {
					await publish();
					this.#unpublished.delete(key);
					return;
				} catch (error) {
					if (attempt >= 2)
						throw invalid(
							"args",
							`Delivered to agent but failed to publish comment. Retry to publish only: ${String(error)}`,
							{ message: messages.message("publishFailed") },
						);
					await sleep(50 * (attempt + 1), BACKGROUND_CONTEXT);
				}
			}
		} finally {
			this.#pending.delete(key);
			resolve();
		}
	}
}

// Preserve the v3 single-comment idempotency key across a server restart.
export function reviewKey({ comment, body }: Comment) {
	return createHash("sha256").update(JSON.stringify([[[comment, body]], ""])).digest("hex");
}

export async function sendComment(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	session: SessionId,
	row: Comment,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const principal = ctx.principal;
	if (principal?.kind !== "person")
		throw forbidden("vcs: only a person sends comments", {
			message: messages.message("peopleSend"),
		});
	const data: ReviewCommentsData = { note: "", root: row.anchor.root, comments: [sentOf(row)] };
	const text = inputFor(row);
	if (!text)
		throw invalid("args", "Comment exceeds 12,000 characters.", {
			message: messages.message("tooLong"),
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
						requestId: `uesyn.threads:${reviewKey(row)}`,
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

/** A comment as the agent reads it. */
function sentOf({ comment, parent, anchor, body }: Comment): SentComment {
	const sent: SentComment = {
		comment,
		path: appendedPath(anchor.root, anchor.path)!,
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
