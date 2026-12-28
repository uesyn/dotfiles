import { test } from "node:test";
import assert from "node:assert/strict";
import { admission, fanOut, deliveryPool, retryDelivery, schedule } from "../delivery.ts";

test("distinct events are spaced, not dropped, within the per-session horizon", () => {
	const starts = new Map();
	assert.equal(schedule(starts, "first", 0, 3000), 250);
	assert.equal(schedule(starts, "first", 50, 3000), 1250);
	assert.equal(schedule(starts, "second", 50, 3000), 300);
	assert.equal(schedule(starts, "first", 100, 2000), undefined);
	assert.equal(schedule(starts, "first", 100, 3000), 2250);
});

test("concurrent devices progress in FIFO order even when a send stalls or fails", async () => {
	const pool = deliveryPool(2),
		slow = Promise.withResolvers(),
		progress = Promise.withResolvers();
	const order = [];
	const work = Promise.allSettled(
		[0, 1, 2, 3].map((n) =>
			pool(async () => {
				order.push(n);
				if (n === 0) await slow.promise;
				if (n === 1) throw Error("send failed");
				if (n === 3) progress.resolve();
			}),
		),
	);
	assert.deepEqual(order, [0, 1]);
	await progress.promise;
	assert.deepEqual(order, [0, 1, 2, 3]);
	slow.resolve();
	assert.deepEqual(
		(await work).map((r) => r.status),
		["fulfilled", "rejected", "fulfilled", "fulfilled"],
	);
});

test("retry respects expiry, cancellation and permanent failures", async () => {
	let calls = 0;
	const stop = new AbortController();
	stop.abort();
	const send = async () => {
		calls++;
		return 410;
	};
	await retryDelivery(send, Date.now() + 60000, stop.signal);
	await retryDelivery(send, Date.now() - 1);
	assert.equal(calls, 0);
	await retryDelivery(send, Date.now() + 60000);
	await retryDelivery(async () => {
		calls++;
		return 429;
	}, Date.now() + 1000);
	assert.equal(calls, 2);
});

test("pending work is bounded per session and globally and slots are reusable", async () => {
	const reserve = admission(2, 1);
	const release = reserve("session");
	assert.equal(reserve("session"), undefined);
	const other = reserve("other");
	assert.equal(reserve("third"), undefined);
	release();
	assert.ok(reserve("third"));
	other();
	const visited = [];
	const done = fanOut(
		Array.from({ length: 100 }, (_, n) => n),
		async (n) => {
			visited.push(n);
			if (n === 0) throw Error("bad device");
		},
		() => visited.length < 12,
	);
	assert.equal(visited.length, 8);
	await done;
	assert.equal(visited.length, 12);
});
