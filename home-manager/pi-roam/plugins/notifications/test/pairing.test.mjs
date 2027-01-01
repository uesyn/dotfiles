import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { challenge, delay } from "../pairing.ts";

const reg = { active: {} };
const message = (source, challenge) => Object.assign(new Event("message"), { source, data: { type: "pair", challenge } });

test("pairing accepts only the active worker, including a push before the HTTP response", async () => {
	const worker = new EventTarget();
	const start = async () => {
		worker.dispatchEvent(message({}, "wrong"));
		worker.dispatchEvent(message(reg.active, "right"));
	};
	assert.equal(await challenge(worker, reg, start, new AbortController().signal, Error()), "right");
	assert.equal(getEventListeners(worker, "message").length, 0);
});

test("closing the page cancels both the listener and the pending request", async () => {
	const worker = new EventTarget();
	const page = new AbortController();
	let request;
	const pending = challenge(worker, reg, (signal) => {
		request = signal;
		return delay(60000, signal);
	}, page.signal, Error());
	page.abort();
	await assert.rejects(pending, { name: "AbortError" });
	assert.equal(request.aborted, true);
	assert.equal(getEventListeners(worker, "message").length, 0);
});

test("a stalled HTTP request counts against the confirmation deadline", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const worker = new EventTarget();
	const pending = challenge(worker, reg, (signal) => delay(60000, signal), new AbortController().signal, Error("timeout"));
	t.mock.timers.tick(45000);
	await assert.rejects(pending, /timeout/);
	assert.equal(getEventListeners(worker, "message").length, 0);
});
