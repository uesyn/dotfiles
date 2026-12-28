import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	fauxAssistantMessage as reply,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import { client } from "./client.ts";

test(
	"Btw task protocol on a real isolated worker",
	{ timeout: 60000 },
	async (t) => {
		const copy = await mkdtemp(join(tmpdir(), "btw-probe-"));
		t.after(() => rm(copy, { recursive: true, force: true }));
		await cp(join(import.meta.dirname, ".."), copy, {
			recursive: true,
			filter: (path) => !["node_modules", ".git"].includes(basename(path)),
		});
		const s = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => s.close(ctx));
		const principal = await owner(s, ctx);
		const h = await testHarness(s, { plugins: [copy] }, ctx);
		t.after(() => h.close(ctx));
		const remote = client(h, principal);
		const ask = async (thread: string) =>
			(await remote.ask("private-query-" + thread)).answer;
		for (const phase of ["cold", "restart", "reload"]) {
			if (phase === "restart") await h.restart(ctx);
			if (phase === "reload") await h.reload(ctx);
			const open = await h.harness(ctx);

			const writes: string[] = [];
			const observation = open.durable.observeCommits({
				advance({ changes }) {
					for (const change of changes) writes.push(JSON.stringify(change));
				},
				end() {},
			});
			let sent = "";
			h.respond([
				(request) => {
					sent = JSON.stringify(request.messages);
					return reply("private-answer-" + phase);
				},
			]);
			assert.equal(await ask(phase), "private-answer-" + phase);
			observation.detach();
			assert.match(sent, /private-query-/);
			assert.equal(sent.includes("main-marker"), phase !== "cold");
			assert.match(writes.join(""), /uesyn.btw.question/);
			assert.doesNotMatch(
				writes.join(""),
				/"type":"(entry|submission)"|pi\.inbox/,
			);
			t.diagnostic(phase + ": " + writes.length + " stored changes");
			if (phase === "cold") {
				h.respond([reply("main-ok")]);
				assert.equal((await h.ask("main-marker", ctx)).status, "done");
			}
		}
		const first = Promise.withResolvers<void>(),
			resume = Promise.withResolvers<void>();
		h.respond([
			async () => {
				first.resolve();
				await resume.promise;
				return reply("A");
			},
			reply("B"),
		]);
		const a = ask("A");
		try {
			await first.promise;
			assert.equal(await ask("B"), "B");
		} finally {
			resume.resolve();
		}
		assert.equal(await a, "A");
		const start = Promise.withResolvers<void>(),
			release = Promise.withResolvers<void>();
		h.respond([
			async () => {
				start.resolve();
				await release.promise;
				return reply("main-finished");
			},
			reply("overlap"),
		]);
		const main = h.ask("busy", ctx);
		try {
			await start.promise;
			assert.equal(await ask("busy"), "overlap");
		} finally {
			release.resolve();
		}
		assert.equal((await main).status, "done");

		const root = await (await h.harness(ctx)).durable.root(ctx);
		const ref = (await root.agent(ctx)).model!;
		// A model change must not forward the previous thread to a new model.
		const opened = Promise.withResolvers<void>(),
			go = Promise.withResolvers<void>();
		h.respond([
			async () => {
				opened.resolve();
				await go.promise;
				return reply("discard");
			},
		]);
		const running = await remote.start("before-switch");
		await opened.promise;
		try {
			await root.configure(
				{ model: { ...ref, modelId: "faux-thinking" } },
				ctx,
			);
		} finally {
			go.resolve();
		}
		const receipt = await (
			await h.harness(ctx)
		).durable.waitForTask(running.task as TaskId, ctx);
		assert.equal(receipt.state.outcome.status, "aborted");
		assert.equal(
			(await remote.list()).find((row) => row.thread === running.thread)!.error,
			"contextChanged",
		);
		await assert.rejects(remote.start("do not forward", running.thread));
		assert.doesNotMatch(JSON.stringify(await remote.list()), /discard/);
		h.respond([(_req, _options, _state, model) => reply(model.id)]);
		assert.equal(await ask("switch"), "faux-thinking");

		assert.deepEqual(h.errors, []);
		assert.deepEqual(s.errors, []);
	},
);
