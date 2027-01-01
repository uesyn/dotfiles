import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { subset } from "../../../tests/review.mjs";
import { markKey } from "../latest.ts";
import { reviewCall } from "../machine.ts";
import { messages } from "../messages.ts";
import { Personal } from "../personal.ts";

test("point lookup isolates staged progress, retains undo generations and follows epoch resets", async (t) => {
	const server = await testServer({ plugins: [await subset(t, ["changes", "viewers"])] }, context);
	t.after(() => server.close(context));
	const { person } = await owner(server, context);
	await server.host.root(async (ctx) => {
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: await things.pi({}, ctx),
				name: "Review lookup",
				input: { model: null, location: null },
				by: { kind: "person", person },
			},
			ctx,
		);
		const owner = { session: sessionOf(workspace), person, machine, worktree: "work", folder: server.home };
		const store = await ctx.get(Personal, {});
		const path = markKey("file", "staged");
		assert.equal(await store.lookup({ owner, path }, ctx), null);
		const range = await store.select({ owner, base: "a".repeat(40) }, ctx);
		const target = { owner, path, epoch: range.epoch };
		assert.equal(await store.mark({ ...target, expected: 0, version: { kind: "deleted" } }, ctx), true);
		assert.deepEqual(await store.lookup({ owner, path }, ctx), { range, generation: 1 });
		assert.deepEqual(await store.lookup({ owner, path: "file" }, ctx), { range, generation: 0 });
		assert.equal(await store.mark({ ...target, expected: 1, version: null }, ctx), true);
		assert.deepEqual(await store.lookup({ owner, path }, ctx), { range, generation: 2 });
		const next = await store.select({ owner, expected: range.epoch, base: "b".repeat(40) }, ctx);
		assert.deepEqual(await store.lookup({ owner, path }, ctx), { range: next, generation: 0 });
	}, context);
	assert.deepEqual(server.errors, []);
});

test("a machine failure reports unavailability, not an expired review", async () => {
	const on = { platform: "posix", env: { exec: async () => ({ ok: false }) } };
	await assert.rejects(reviewCall(on, ".", { kind: "history" }, context), {
		code: "invalid",
		reason: "args",
		details: { message: messages.message("unavailable") },
	});
});
