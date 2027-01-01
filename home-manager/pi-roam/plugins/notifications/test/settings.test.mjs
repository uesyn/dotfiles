import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsQueue } from "../settings.ts";

test("closing the panel drops its refresh, not the edit; reopening waits for the edit", async () => {
	const settings = settingsQueue();
	const old = new AbortController();
	const next = new AbortController();
	const gate = Promise.withResolvers();
	let complete = true;
	const saved = settings.write(async () => {
		await gate.promise;
		complete = false;
	});
	const refresh = settings.read(old.signal, async () => assert.fail("read from a closed panel"));
	old.abort();
	const reopened = settings.read(next.signal, async () => complete);
	await Promise.resolve();
	gate.resolve();
	await saved;
	await assert.rejects(refresh, { name: "AbortError" });
	assert.equal(await reopened, false);
});

test("a write during an in-flight read invalidates the old snapshot", async () => {
	const settings = settingsQueue();
	const started = Promise.withResolvers();
	const reply = Promise.withResolvers();
	let reads = 0;
	const result = settings.read(new AbortController().signal, async () => {
		if (++reads > 1) return "new";
		started.resolve();
		return reply.promise;
	});
	await started.promise;
	await settings.write(async () => {});
	reply.resolve("old");
	assert.equal(await result, "new");
	assert.equal(reads, 2);
});

test("edits run in order and a failed edit does not poison the next panel", async () => {
	const settings = settingsQueue();
	const events = [];
	const first = settings.write(async () => {
		await Promise.resolve();
		events.push("first");
		throw Error("refused");
	});
	const second = settings.write(async () => events.push("second"));
	const result = settings.read(new AbortController().signal, async () => [...events]);
	await assert.rejects(first, /refused/);
	await second;
	assert.deepEqual(await result, ["first", "second"]);
});

test("a late response cannot update a closed panel even if the transport ignores abort", async () => {
	const settings = settingsQueue();
	const panel = new AbortController();
	const started = Promise.withResolvers();
	const reply = Promise.withResolvers();
	const result = settings.read(panel.signal, async (signal) => {
		assert.equal(signal, panel.signal);
		started.resolve();
		return reply.promise;
	});
	await started.promise;
	panel.abort();
	reply.resolve("old");
	await assert.rejects(result, { name: "AbortError" });
});
