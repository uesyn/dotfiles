import {
	BACKGROUND_CONTEXT as ctx,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	ROOT_CONVERSATION,
	type testHarness,
	type owner,
} from "@earendil-works/pi-roam/v1/testing";
import { History } from "../contract.ts";
import type { TaskId } from "@earendil-works/pi-roam/v1/worker";
import assert from "node:assert/strict";
export function client(
	h: Awaited<ReturnType<typeof testHarness>>,
	principal: Awaited<ReturnType<typeof owner>>,
) {
	const params = { session: h.session, conversation: ROOT_CONVERSATION };
	const start = (question: string, thread = "", turn = 0) =>
		h.host.root(
			async (c) =>
				(await c.get(History, params)).start!({ thread, question, turn }, c),
			ctx,
			{ principal },
		);
	const list = () =>
		h.host.root(
			async (c) => {
				const side = await c.get(History, params);
				if (!side.start) throw new Error("denied");
				await until(side.loaded!, (x) => x, c);
				return side.threads!.value;
			},
			withAbortSignal(AbortSignal.timeout(5000), ctx),
			{ principal },
		);
	return {
		start,
		list,
		async ask(question: string, thread = "", turn = 0) {
			const info = await start(question, thread, turn);
			const receipt = await (
				await h.harness(ctx)
			).durable.waitForTask(
				info.task as TaskId,
				withAbortSignal(AbortSignal.timeout(7000), ctx),
			);
			const row = (await list()).find((x) => x.thread === info.thread);
			assert.equal(
				receipt.state.outcome.status,
				"completed",
				JSON.stringify({ receipt, error: row?.error }),
			);
			assert.ok(row);
			return { ...row.history[turn]!, thread: info.thread };
		},
		stop: (thread: string, task: number) =>
			h.host.root(
				async (c) => (await c.get(History, params)).stop!({ thread, task }, c),
				ctx,
				{ principal },
			),
		remove: (thread: string) =>
			h.host.root(
				async (c) => (await c.get(History, params)).remove!({ thread }, c),
				ctx,
				{ principal },
			),
	};
}
