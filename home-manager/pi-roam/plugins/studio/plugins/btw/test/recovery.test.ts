import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import {
	BACKGROUND_CONTEXT as ctx,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	ROOT_CONVERSATION,
	owner,
	person,
	testHarness,
	testServer,
	TEST_MODEL_PROVIDER,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import {
	fauxAssistantMessage as reply,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import { client } from "./client.ts";
import { Index, indexKey, INTERRUPTED, Body, WorkDoc } from "../documents.ts";

test(
	"Btw persistence: isolated session, deletion, recovery and authorization",
	{ timeout: 60000 },
	async (t) => {
		const copy = await mkdtemp(join(tmpdir(), "btw-durable-"));
		t.after(() => rm(copy, { recursive: true, force: true }));
		await cp(join(import.meta.dirname, ".."), copy, {
			recursive: true,
			filter: (p) => !["node_modules", ".git"].includes(basename(p)),
		});
		const s = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => s.close(ctx));
		const h = await testHarness(s, { plugins: [copy] }, ctx);
		t.after(() => h.close(ctx));
		const a = await owner(s, ctx),
			b = await person(s, { name: "Editor", in: [h.workspace] }, ctx);
		const one = client(h, a),
			two = client(h, b);
		const durable = async () => (await h.harness(ctx)).durable;
		async function wait(id: number, status = "completed") {
			const receipt = await (
				await durable()
			).waitForTask(
				id as TaskId,
				withAbortSignal(AbortSignal.timeout(6000), ctx),
			);
			assert.equal(
				receipt.state.outcome.status,
				status,
				JSON.stringify(receipt),
			);
			assert.doesNotMatch(
				JSON.stringify(receipt),
				/checkpoint\?|resumed|late-answer|old-marker/,
			);
			assert.equal(
				await (await durable()).snapshot(WorkDoc, String(receipt.input), ctx),
				undefined,
			);
			return String(receipt.input);
		}
		const root = await (await durable()).root(ctx);
		const before = (await root.context(ctx)).messages;
		h.respond([reply("A!"), reply("B!")]);
		const first = await one.start("same");
		const key = await wait(first.task);
		assert.deepEqual(await two.list(), []);
		assert.equal(await two.remove(key), false);
		await assert.rejects(two.start("foreign", key, 1));
		const other = await two.start("same");
		await wait(other.task);
		await h.reload(ctx);
		assert.equal((await one.list())[0]?.history[0]?.answer, "A!");
		await h.restart(ctx);
		assert.equal((await one.list())[0]?.history[0]?.answer, "A!");
		// Simulate a scheduler terminal receipt without the task cleanup commit.
		const d = await durable();
		await d.commit(async (tx) => {
			const row = (
				await tx.doc(Index, indexKey(a.person, ROOT_CONVERSATION), null)
			).items[0]!;
			row.task = first.task;
			row.waiting = "interrupted";
			await tx.doc(WorkDoc, key, null);
		}, ctx);
		await h.restart(ctx);
		const repaired = (await one.list())[0]!;
		assert.equal(repaired.task, 0);
		assert.equal(repaired.error, INTERRUPTED);
		assert.equal(
			await (await durable()).snapshot(WorkDoc, key, ctx),
			undefined,
		);
		h.respond([reply("retry ok")]);
		assert.equal((await one.ask("retry", key, 1)).answer, "retry ok");
		assert.equal(await one.remove(key), true);
		assert.equal(await one.remove(key), false);
		await assert.rejects(one.start("stale", key, 0));
		await h.restart(ctx);
		assert.deepEqual(await one.list(), []);
		assert.equal(await (await durable()).snapshot(Body, key, ctx), undefined);
		assert.equal((await two.list())[0]?.history[0]?.answer, "B!");
		t.diagnostic("restored, retired and isolated");
		// Reload can leave the original invocation running or resume it on a replacement harness.
		const live = Promise.withResolvers<void>(),
			release = Promise.withResolvers<void>();
		let attempts = 0;
		h.respond([
			async (_, o) => {
				attempts++;
				o!.signal!.addEventListener("abort", () => release.resolve(), {
					once: true,
				});
				live.resolve();
				await release.promise;
				return reply("original");
			},
			() => {
				attempts++;
				return reply("replacement");
			},
		]);
		const pending = await one.start("wait");
		await live.promise;
		await two.stop(pending.thread, pending.task);
		await assert.rejects(one.start("duplicate", pending.thread));
		try {
			await h.reload(ctx);
		} finally {
			release.resolve();
		}
		await wait(pending.task);
		assert.ok(attempts === 1 || attempts === 2);
		assert.equal(
			(await one.list())[0]?.history[0]?.answer,
			attempts === 1 ? "original" : "replacement",
		);
		t.diagnostic(`in-flight reload: ${attempts} provider call(s)`);
		await one.remove(pending.thread);
		for (const action of ["restart", "remove", "stop", "expired", "revoke"]) {
			const started = Promise.withResolvers<void>();
			let calls = 0;
			h.respond([
				async (_, o) => {
					calls++;
					started.resolve();
					await new Promise<void>((resolve) =>
						o!.signal!.addEventListener("abort", () => resolve(), {
							once: true,
						}),
					);
					return reply("late-answer");
				},
				() => {
					calls++;
					return reply("resumed");
				},
			]);
			const user = action === "revoke" ? two : one;
			const { thread, task: id } = await user.start("checkpoint?");
			await started.promise;
			if (action === "revoke")
				await (
					await thingsStore(s.host, ctx)
				).unsetRole(
					{
						workspace: h.workspace,
						party: { kind: "person", person: b.person },
					},
					ctx,
				);
			if (action === "expired") {
				const d = await durable();
				const seed = await d.snapshot(Body, thread, ctx);
				assert.ok(seed);
				await d.commit(async (tx) => {
					(await tx.doc(Body, thread, seed)).deadline = Date.now() - 1;
				}, ctx);
			}
			if (action === "remove") assert.equal(await user.remove(thread), true);
			else if (action === "stop") await user.stop(thread, id);
			else await h.restart(ctx);
			const bodyKey = await wait(
				id,
				action === "restart" ? "completed" : "aborted",
			);
			assert.equal(calls, action === "restart" ? 2 : 1);
			if (action === "remove") {
				assert.equal(
					await (await durable()).snapshot(Body, bodyKey, ctx),
					undefined,
				);
				h.respond([reply("replacement")]);
				const replacement = await one.ask("new-generation");
				assert.equal(replacement.answer, "replacement");
				assert.equal(await one.remove(replacement.thread), true);
			}
			if (action === "stop" || action === "expired") {
				await h.restart(ctx);
				const stopped = (await one.list()).find((x) => x.thread === thread);
				assert.equal(stopped?.task, 0);
				assert.ok(stopped?.error);
				assert.equal(await one.remove(thread), true);
			}
			if (action === "revoke") await assert.rejects(user.list());
			await h.restart(ctx);
			const rows = await one.list();
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.history[0]?.answer, "resumed");
			assert.equal(calls, action === "restart" ? 2 : 1);
			t.diagnostic(action + " ok");
		}
		assert.deepEqual(
			(await (await (await durable()).root(ctx)).context(ctx)).messages,
			before,
		);
		// Revocation during an open stream must stop it even without a restart.
		const guest = await person(s, { name: "Member", in: [h.workspace] }, ctx);
		const stream = Promise.withResolvers<void>();
		h.respond([
			async (_, options) => {
				stream.resolve();
				await new Promise<void>((r) =>
					options!.signal!.addEventListener("abort", () => r(), { once: true }),
				);
				return reply("late-answer");
			},
		]);
		const active = await client(h, guest).start("checkpoint?");
		await stream.promise;
		await (
			await thingsStore(s.host, ctx)
		).unsetRole(
			{
				workspace: h.workspace,
				party: { kind: "person", person: guest.person },
			},
			ctx,
		);
		await wait(active.task, "aborted");
		await assert.rejects(client(h, guest).list());
		const branch = await (
			await durable()
		).createConversation({ ownership: { kind: "ownerless" } }, ctx);
		await branch.reset("old-marker", ctx);
		await branch.reset(undefined, ctx);
		await h.restart(ctx);
		const retained = await (await durable()).conversation(branch.id, ctx);
		assert.ok(retained);
		assert.match(
			JSON.stringify((await retained.entries({}, 50, undefined, ctx)).items),
			/old-marker/,
		);
		assert.doesNotMatch(
			JSON.stringify((await retained.context(ctx)).messages),
			/old-marker/,
		);
		assert.deepEqual(h.errors, []);
		assert.deepEqual(s.errors, []);
	},
);
