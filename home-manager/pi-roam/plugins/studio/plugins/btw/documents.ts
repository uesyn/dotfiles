import { type Context, type PersonId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDocFamily,
	type Harness,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { TaskError } from "./messages.ts";
import { btw } from "./plugin.ts";
import type { Thread } from "./contract.ts";

export const QUESTION = btw.id("question");
export const INTERRUPTED = "interrupted" satisfies TaskError;
export const indexKey = (person: PersonId, conversation: ConversationKey) =>
	JSON.stringify([person, conversation]);
export const Index = defineDocFamily<{ items: Thread[] }, null>({
	kind: btw.id("threads"),
	family: true,
	scope: "session",
	version: 1,
	initial: () => ({ items: [] }),
	checkpointWhen: () => true,
});
export type Seed = {
	person: PersonId;
	conversation: ConversationKey;
	provider: string;
	model: string;
	location: string;
	prefix: string;
};
export const Body = defineDocFamily<Seed & { deadline: number }, Seed>({
	kind: btw.id("context"),
	family: true,
	scope: "session",
	version: 1,
	initial: (seed) => ({ ...seed, deadline: 0 }),
	checkpointWhen: () => true,
});
export function fits(items: Thread[]) {
	return Buffer.byteLength(JSON.stringify(items)) <= 1024 * 1024;
}
type Work = {
	messages: string;
	round: number;
	calls: number;
	reads: number;
	cached: number;
	input: number;
	attempt: number;
	sends: number;
};
// A checkpoint contains tool output, so keep it in a retireable document, not the task table.
export const WorkDoc = defineDocFamily<Work, null>({
	kind: btw.id("work"),
	family: true,
	scope: "session",
	version: 1,
	initial: () => ({
		messages: "[]",
		round: 0,
		calls: 0,
		reads: 0,
		cached: 0,
		input: 0,
		attempt: 0,
		sends: 0,
	}),
	checkpointWhen: () => true,
});
export const completed = {
	status: "terminal",
	outcome: { status: "completed", result: null },
} as const;
export const aborted = {
	status: "terminal",
	outcome: { status: "aborted" },
} as const;
export async function current(tx: Tx, body: Seed, thread: string, id: TaskId) {
	const index = await tx.doc(
		Index,
		indexKey(body.person, body.conversation),
		null,
	);
	const row = index.items.find((x) => x.thread === thread && x.task === id);
	return row ? { index, row } : undefined;
}
export async function clear(
	tx: Tx,
	body: Seed | undefined,
	key: string,
	id: TaskId,
	error: TaskError,
) {
	if (body) {
		const live = await current(tx, body, key, id);
		if (live) {
			live.row.error = error;
			live.row.task = 0;
			await tx.retireDoc(WorkDoc, key);
		}
	}
	return aborted;
}

// The scheduler may fault a task without invoking its abort handler. Read all
// task records before writes, on the same transaction line as answer publication.
export async function reconcile(durable: Harness, who: string, ctx: Context) {
	const saved = await durable.snapshot(Index, who, ctx);
	if (!saved?.items.some((row) => row.task)) return;
	await durable.commit(async (tx) => {
		const index = await tx.doc(Index, who, null);
		const stale: string[] = [];
		for (const row of index.items) {
			if (!row.task) continue;
			const record = await tx.task(row.task as TaskId);
			if (
				!record ||
				record.state.status === "terminal" ||
				record.kind !== QUESTION ||
				record.input !== row.thread
			)
				stale.push(row.thread);
		}
		for (const row of index.items) {
			if (!stale.includes(row.thread)) continue;
			row.task = 0;
			row.error = INTERRUPTED;
			await tx.retireDoc(WorkDoc, row.thread);
		}
	}, ctx);
}
