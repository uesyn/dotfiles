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
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	fauxAssistantMessage as reply,
	fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { Side } from "../contract.ts";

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
		await h.host.root(
			async (c) => {
				const remote = await c.get(Side, {
					session: h.session,
					conversation: ROOT_CONVERSATION,
					thread: "test",
				});
				const first = await remote.ask!({ question: "first", turn: 0 }, c);
				assert.equal(first.answer, "side");
				assert.equal(first.reads, 1);
				assert.equal(
					(await remote.ask!({ question: "second", turn: 1 }, c)).answer,
					"follow",
				);
				const other = await c.get(Side, {
					session: h.session,
					conversation: ROOT_CONVERSATION,
					thread: "another",
				});
				assert.equal(
					(await other.ask!({ question: "new topic", turn: 0 }, c)).answer,
					"fresh",
				);
			},
			ctx,
			{ principal },
		);
		assert.match(JSON.stringify(requests[0]), /hello/);
		assert.match(
			JSON.stringify(requests[1]),
			/Only enabled project file reads/,
		);
		assert.match(JSON.stringify(requests[2]), /Private read-only questions/);
		assert.match(JSON.stringify(requests[3]), /first/);
		assert.doesNotMatch(
			JSON.stringify(requests[4]),
			/Private read-only questions/,
		);

		assert.deepEqual((await main.context(ctx)).messages, before.messages);
		assert.deepEqual(h.errors, []);
		assert.deepEqual(s.errors, []);
	},
);
