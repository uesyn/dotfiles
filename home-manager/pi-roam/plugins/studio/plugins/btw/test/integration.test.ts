import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
	thingsStore,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	fauxAssistantMessage as reply,
	fauxToolCall,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import { client } from "./client.ts";

test(
	"side calls, tool denial and followups leave main untouched",
	{ timeout: 60000 },
	async (t) => {
		const copy = await mkdtemp(join(tmpdir(), "btw-test-"));
		t.after(() => rm(copy, { recursive: true, force: true }));
		await cp(join(import.meta.dirname, ".."), copy, {
			recursive: true,
			filter: (path) => !["node_modules", ".git"].includes(basename(path)),
		});
		const s = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => s.close(ctx));
		const principal = await owner(s, ctx);
		const db = await thingsStore(s.host, ctx);
		const device = (await db.placesIn(db.pi, ctx)).find(
			(p) => p.kind === "pi.environments.this-device",
		)!;
		const h = await testHarness(
			s,
			{
				plugins: [copy, builtInPlugin("tools"), builtInPlugin("environments")],
				location: {
					machine:
						device.thing as import("@earendil-works/pi-roam/v1/environments").MachineId,
					folder:
						copy as import("@earendil-works/pi-roam/v1/harness").Location["folder"],
				},
			},
			ctx,
		);
		t.after(() => h.close(ctx));
		const remote = client(h, principal);
		let advertised: string[] = [];
		h.respond([
			(request) => {
				advertised = request.messages.flatMap((m) =>
					m.role === "system" ? (m.toolsAdded?.map((t) => t.name) ?? []) : [],
				);
				return reply("cold");
			},
		]);
		await remote.ask("before Main");
		assert.deepEqual(advertised, ["read"]);
		// The 101st model call can answer after 100 single-read rounds.
		const read = () => fauxToolCall("read", { path: "plugin.json", limit: 1 });
		h.respond([
			...Array.from({ length: 100 }, () =>
				reply([read()], { stopReason: "toolUse" }),
			),
			reply("researched"),
		]);
		const durable = (await h.harness(ctx)).durable;
		const research = await remote.start("deep research");
		await durable.waitForTask(research.task as TaskId, ctx);
		const resultRow = (await remote.list()).find(
			(x) => x.thread === research.thread,
		);
		assert.equal(resultRow?.history[0]?.reads, 100);
		assert.equal(resultRow?.history[0]?.answer, "researched");

		// A batch can exceed the tool budget even in the first round.
		h.respond([
			reply(Array.from({ length: 101 }, read), { stopReason: "toolUse" }),
		]);
		const excess = await remote.start("too many reads");
		await durable.waitForTask(excess.task as TaskId, ctx);
		assert.equal(
			(await remote.list()).find((x) => x.thread === excess.thread)?.error,
			"investigationLimit",
		);

		const requests: unknown[] = [];
		h.respond([
			reply("main"),
			...[
				reply([fauxToolCall("write", { path: "never", content: "x" })], {
					stopReason: "toolUse",
				}),
				reply([fauxToolCall("read", { path: "plugin.json" })], {
					stopReason: "toolUse",
				}),
				reply("side"),
				reply("follow"),
				reply("fresh"),
			].map(
				(step) =>
					(
						c: import("@earendil-works/pi-roam/v1/worker").TranscriptContext,
					) => {
						requests.push(c.messages);
						return step;
					},
			),
		]);
		assert.equal((await h.ask("hello", ctx)).status, "done");
		const main = await (await h.harness(ctx)).durable.root(ctx),
			before = await main.context(ctx);
		const first = await remote.ask("first");
		assert.equal(first.answer, "side");
		assert.equal(first.reads, 1);
		assert.equal(
			(await remote.ask("second", first.thread, 1)).answer,
			"follow",
		);
		assert.equal((await remote.ask("new topic")).answer, "fresh");
		assert.match(JSON.stringify(requests[0]), /hello/);
		assert.match(
			JSON.stringify(requests[1]),
			/Only enabled project file reads/,
		);
		assert.match(JSON.stringify(requests[2]), /Private read-only questions/);
		assert.match(JSON.stringify(requests[3]), /first/);
		assert.doesNotMatch(
			JSON.stringify(requests[3]),
			/Private read-only questions|Only enabled project file reads/,
		);
		assert.doesNotMatch(
			JSON.stringify(requests[4]),
			/Private read-only questions/,
		);

		// Finish a read round, interrupt the next request, and resume from its committed result.
		const afterRead = Promise.withResolvers<void>();
		let restored = "";
		h.respond([
			reply([fauxToolCall("read", { path: "plugin.json" })], {
				stopReason: "toolUse",
			}),
			async (_, options) => {
				afterRead.resolve();
				await new Promise<void>((resolve) =>
					options!.signal!.addEventListener("abort", () => resolve(), {
						once: true,
					}),
				);
				return reply("late");
			},
			(request) => {
				restored = JSON.stringify(request.messages);
				return reply("recovered");
			},
		]);
		const checkpoint = await remote.start("checkpoint");
		await afterRead.promise;
		await h.restart(ctx);
		const resumed = (await h.harness(ctx)).durable;
		const receipt = await resumed.waitForTask(checkpoint.task as TaskId, ctx);
		assert.equal(receipt.state.outcome.status, "completed");
		assert.match(restored, /Private read-only questions/);
		const recovered = (await remote.list()).find(
			(x) => x.thread === checkpoint.thread,
		);
		assert.equal(recovered?.history[0]?.answer, "recovered");
		assert.equal(recovered?.history[0]?.reads, 1);
		assert.doesNotMatch(
			JSON.stringify(recovered),
			/Private read-only questions/,
		);
		assert.deepEqual(
			(await (await resumed.root(ctx)).context(ctx)).messages,
			before.messages,
		);
		// Disable read after committing a result but before the interrupted round resumes.
		const entered = Promise.withResolvers<void>();
		let sends = 0;
		h.respond([
			reply([fauxToolCall("read", { path: "plugin.json" })], {
				stopReason: "toolUse",
			}),
			async (_, options) => {
				entered.resolve();
				await new Promise<void>((r) =>
					options!.signal!.addEventListener("abort", () => r(), { once: true }),
				);
				return reply("late");
			},
			() => {
				sends++;
				return reply("unexpected");
			},
		]);
		const blocked = await remote.start("lost read");
		await entered.promise;
		await (await resumed.root(ctx)).configure({ tools: [] }, ctx);
		await h.restart(ctx);
		const result = await (
			await h.harness(ctx)
		).durable.waitForTask(blocked.task as TaskId, ctx);
		assert.equal(result.state.outcome.status, "aborted");
		assert.equal(sends, 0);
		assert.equal(
			(await remote.list()).find((row) => row.thread === blocked.thread)!.error,
			"readDisabled",
		);
		assert.deepEqual(h.errors, []);
		assert.deepEqual(s.errors, []);
	},
);
