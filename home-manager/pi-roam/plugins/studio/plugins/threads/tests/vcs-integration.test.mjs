import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureGit, subset } from "../../../tests/review.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Deliveries, reviewKey } from "../send.ts";
import { CommentsStore, serveStore } from "../store.ts";
import { serveVcs } from "../vcs-object.ts";
import * as local from "../contract.ts";

async function fixture(t, leaveOut = []) {
	const server = await testServer({ plugins: [await subset(t, ["threads"])], leaveOut }, context);
	t.after(() => server.close(context));
	const user = await owner(server, context);
	const createSession = (name) => server.host.root(async (ctx) => {
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: await things.pi({}, ctx),
				name,
				input: { model: null, location: null },
				by: { kind: "person", person: user.person },
			},
			ctx,
		);
		return { machine, session: sessionOf(workspace) };
	}, context);
	const { session, machine } = await createSession("Review test");
	const client = await server.client(user, context);
	const run = (fn) => client.root(async (ctx) => fn(await ctx.get(local.Vcs, { session }), ctx), context);
	return { server, session, createSession, user, run, at: { machine, folder: server.home } };
}
test("Threads owns both the review API and its stored identities", () => {
	assert.equal(local.REVIEW_TOOLS, "uesyn__threads__tools");
	assert.equal(local.Vcs.name, "uesyn.threads.review");
	assert.equal(local.ReviewComments.kind, "uesyn.threads.comments");
	assert.equal(local.ReviewToolsKind.name, "uesyn.threads.switches");
	// The store contract, not just the individual table names, determines which rows are opened.
	assert.equal(CommentsStore.name, "uesyn.threads.store");
	const tables = [];
	serveStore(
		{
			serve: (_, make) =>
				make(
					{},
					{
						table: (table) => tables.push(table.name),
						queries: () => ({}),
					},
				),
		},
		new Deliveries(),
	);
	assert.deepEqual(tables.sort(), ["uesyn.threads.shared-comments", "uesyn.threads.shared-crops"]);
});

test("post-commit lookup failure preserves the reply ID; only confirmed removal clears the session", async () => {
	const events = [];
	const store = {
		comments: {},
		add: async ({ state }) => {
			events.push(state);
			return { comment: "saved" };
		},
		clear: async ({ session }) => events.push(`clear:${session}`),
	};
	let removed = false;
	const things = {
		archivedOf: async () => {
			events.push("lookup");
			if (!removed) throw new Error("offline");
			return [];
		},
	};
	let factory;
	serveVcs({ serve: (_, make) => { factory = make; } }, new Deliveries());
	const reply = (principal) => {
		const review = factory({ session: "s" }, principal, {}, {
			get: (key) => {
				if (key === CommentsStore) return store;
				if (key === Things) return things;
				return { answer: { value: { ticks: ["send", "configure"] } } };
			},
			registry: () => ({}),
			list: () => ({ value: [] }),
		});
		return review.reply({ comment: "root", body: "Reply" }, context);
	};
	const author = { kind: "person", person: "p" };
	assert.deepEqual(await reply(author), { comment: "saved", pending: true });
	assert.deepEqual(await reply({ kind: "worker", session: "s" }), { comment: "saved" });
	assert.deepEqual(events, ["draft", "lookup", "open", "lookup"]);
	removed = true;
	events.length = 0;
	await assert.rejects(reply(author), /session removed/);
	assert.deepEqual(events, ["draft", "lookup", "clear:s"]);
});

test("permanent removal clears only that session’s threads; archiving preserves them", { timeout: 45000 }, async (t) => {
	const { server, session, createSession, user, at } = await fixture(t);
	const { session: other } = await createSession("Other review");
	const things = await thingsStore(server.host, context);
	const snapshot = "/9j/Af/Z";
	const seed = (id) => server.host.root(async (ctx) => {
		const store = await ctx.get(CommentsStore, {});
		return store.add({
			session: id,
			author: { kind: "person", person: user.person },
			authorName: user.name,
			state: "draft",
			body: "Check this area",
			snapshot,
			anchor: {
				machine: at.machine, root: at.folder, path: "example.pdf", side: "new",
				line: 1, endLine: 1, quote: [""], range: { from: "source", to: "source" },
				region: { page: 1, left: 0, top: 0, right: 5000, bottom: 5000, hash: "0".repeat(64) },
			},
		}, ctx);
	}, context);
	const { comment } = await seed(session);
	const { comment: kept } = await seed(other);
	const crop = (id, thread) => server.host.root(async (ctx) =>
		(await ctx.get(CommentsStore, {})).region({ session: id, thread, includeDrafts: true }, ctx), context);
	const rows = () => server.host.root(async (ctx) =>
		(await ctx.get(CommentsStore, {})).list({ session, includeDrafts: true }, ctx), context);
	for (const archived of [true, false]) {
		const result = await things.setArchived({ parent: things.pi, workspace: session, archived }, context);
		assert.equal(result.archived, archived);
		assert.equal((await crop(session, comment)).data, snapshot);
	}
	await things.removeWorkspace({ workspace: session }, context);
	// The removal hook runs asynchronously after the workspace commit.
	while ((await rows()).length) await delay(20, undefined, { signal: t.signal });
	await assert.rejects(crop(session, comment));
	assert.equal((await crop(other, kept)).data, snapshot);
	assert.deepEqual(server.errors, []);
});

test("Threads resolves old-side anchors against the standard Git backend", { timeout: 45000 }, async (t) => {
	const { run, at, server, session } = await fixture(t);
	const { comment } = await run(async (review, ctx) => {
		const cwd = join(at.folder, "repo");
		await mkdir(cwd);
		const git = fixtureGit(cwd);
		git("init", "-q", "-b", "main");
		const path = "demo.ts";
		await writeFile(join(cwd, path), "const a=2;\n");
		git("add", path);
		git("commit", "-qm", "base");
		const revision = git("rev-parse", "HEAD");
		await writeFile(join(cwd, path), "const a=3;\n");
		const location = { ...at, folder: cwd };
		return review.comment(
			{
				at: location,
				anchor: {
					path,
					range: { from: revision, to: revision },
					side: "old",
					line: 1,
					endLine: 1,
					quote: ["const a=2;"],
				},
				body: "Before this edit",
			},
			ctx,
		);
	});
	const [sent] = await server.host.root(
		async (ctx) => (await ctx.get(CommentsStore, {})).list({ session, includeDrafts: true }, ctx),
		context,
	);
	assert.equal(sent.comment, comment);
	assert.equal(sent.state, "open");
	assert.equal(sent.anchor.side, "old");
	assert.deepEqual(sent.anchor.quote, ["const a=2;"]);
	assert.deepEqual(server.errors, []);
});

test(
	"extensionless files can be read and their sent comments survive restart without pi.git",
	{ timeout: 45000 },
	async (t) => {
		const { server, run, at, session } = await fixture(t, ["git"]);
		const path = "Makefile",
			quote = ["all: build"];
		await writeFile(join(at.folder, path), quote[0]);
		const { comment } = await run(async (review, ctx) => {
			const files = await ctx.get(Files, { workspace: session, machine: at.machine });
			const content = await files.read({ path: join(at.folder, path) }, ctx);
			assert.equal(content.kind, "text");
			assert.equal(content.text, quote[0]);
			await assert.rejects(
				review.comment({ at, anchor: { path, side: "new", line: 1, endLine: 1 }, body: "Check this line" }, ctx),
				/no backend|no version control/i,
			);
			return review.source(
				{
					machine: at.machine,
					root: at.folder,
					anchor: { path, side: "new", line: 1, endLine: 1, quote },
					body: "Check this line",
				},
				ctx,
			);
		});
		const restarted = await server.restart(context);
		t.after(() => restarted.close(context));
		const [saved] = await restarted.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session, includeDrafts: true }, ctx),
			context,
		);
		assert.equal(saved.comment, comment);
		assert.equal(saved.state, "open");
		assert.equal(saved.body, "Check this line");
		assert.deepEqual(saved.anchor.range, { from: "source", to: "source" });
		assert.deepEqual(saved.anchor.quote, quote);
		assert.deepEqual(restarted.errors, []);
	},
);

test("a fast region reader waits for publication, which retries without resending", async () => {
	const deliveries = new Deliveries();
	const gate = Promise.withResolvers();
	let published = false,
		attempts = 0,
		sends = 0;
	const sending = deliveries.send(
		"session",
		"a",
		async () => {
			sends++;
		},
		async () => {
			await gate.promise;
			if (++attempts === 1) throw new Error("interrupted store write");
			published = true;
		},
	);
	const reading = deliveries.wait("session", "a", context).then(() => published);
	await assert.rejects(
		deliveries.send(
			"session",
			"a",
			async () => {},
			async () => {},
		),
		/already being sent/,
	);
	assert.equal(deliveries.wait("other", "a", context), undefined);
	gate.resolve();
	await sending;
	assert.equal(await reading, true);
	assert.equal(sends, 1);
	assert.equal(attempts, 2);
});

test("reopening a review after publication failure never delivers the input twice", async () => {
	const deliveries = new Deliveries();
	let sends = 0,
		checks = 0;
	const submit = async (publishOnly) => {
		checks++;
		if (!publishOnly) sends++;
	};
	const fail = async () => {
		throw new Error("store offline");
	};
	await assert.rejects(deliveries.send("s", "a", submit, fail), /publish only/);
	assert.throws(() => deliveries.assertIdle("s", "a"), /Already delivered/);
	await assert.rejects(
		deliveries.send(
			"s",
			"a",
			async () => {
				throw new Error("send permission revoked");
			},
			fail,
		),
		/send permission revoked/,
	);
	await deliveries.send("s", "a", submit, async () => {});
	deliveries.assertIdle("s", "a");
	assert.equal(checks, 2);
	assert.equal(sends, 1);
});

test("single comment retries preserve the v3 key after restart", () => {
	const row = { comment: "a", body: "question" };
	const key = reviewKey(row);
	assert.equal(key, createHash("sha256").update(JSON.stringify([[["a", "question"]], ""])).digest("hex"));
	assert.equal(reviewKey(structuredClone(row)), key);
	assert.notEqual(reviewKey({ ...row, body: "edited" }), key);
});

test("deleting a thread checks pending replies before removing any row or image", async () => {
	const deliveries = new Deliveries();
	const deleted = [];
	// Keep publication paused deterministically; use the real store handlers with a recording transaction.
	const tx = {
		get: async () => ({ parent: "", anchor: { region: {} } }),
		rows: async function* () {
			yield { comment: "reply" };
		},
		delete: (_, { comment }) => deleted.push(comment),
	};
	let store;
	serveStore(
		{
			serve: (_, make) => {
				store = make(
					{},
					{
						table: (table) => table,
						queries: () => ({}),
						tx: (run) => run(tx),
					},
				);
			},
		},
		deliveries,
	);
	const gate = Promise.withResolvers();
	const send = deliveries.send(
		"s",
		"reply",
		async () => {},
		() => gate.promise,
	);
	const remove = () => store.remove({ session: "s", comment: "root" }, context);
	await assert.rejects(remove(), /already being sent/);
	await assert.rejects(store.clear({ session: "s" }, context), /being sent/);
	assert.deepEqual(deleted, []);
	gate.resolve();
	await send;
	await remove();
	assert.deepEqual(deleted, ["root", "root", "reply"]);
});

test("clear forgets unpublished deliveries only on success and only in that session", async () => {
	const deliveries = new Deliveries();
	const fail = async () => {
		throw new Error("offline");
	};
	await Promise.all(
		["s", "s2"].map((session) =>
			assert.rejects(
				deliveries.send(session, "a", async () => {}, fail),
				/publish only/,
			),
		),
	);
	await assert.rejects(deliveries.clear("s", fail), /offline/);
	assert.throws(() => deliveries.assertIdle("s", "a"), /Already delivered/);
	const gate = Promise.withResolvers();
	const clearing = deliveries.clear("s", () => gate.promise);
	await assert.rejects(deliveries.send("s", "a", fail, fail), /being cleared/);
	gate.resolve(null);
	await clearing;
	deliveries.assertIdle("s", "a");
	assert.throws(() => deliveries.assertIdle("s2", "a"), /Already delivered/);
});

test("delivery failure releases waiting readers without opening the drafts", async () => {
	const deliveries = new Deliveries();
	let published = false;
	const sending = deliveries.send(
		"session",
		"a",
		async () => {
			throw new Error("denied");
		},
		async () => {
			published = true;
		},
	);
	const reading = deliveries.wait("session", "a", context);
	await assert.rejects(sending, /denied/);
	await reading;
	assert.equal(published, false);
	assert.equal(deliveries.wait("session", "a", context), undefined);
});

test(
	"existing v3 pending crops survive restart; only the author can resume delivery",
	{ timeout: 45000 },
	async (t) => {
		const { server, run, at, session } = await fixture(t);
		const path = "scans.pdf";
		const bytes = Buffer.alloc(1024 * 1024 + 3);
		await writeFile(join(at.folder, path), bytes);
		const hash = createHash("sha256").update(bytes).digest("hex");
		// The store treats JPEG bytes as opaque. Browser tests exercise decoding.
		const images = ["/9j/Af/Z", "/9j/Av/Z"];
		const user = await owner(server, context);
		const ids = [];
		for (const [i, data] of images.entries()) {
			const page = i + 1;
			const { comment } = await server.host.root(async ctx => (await ctx.get(CommentsStore, {})).add({
				session, author: { kind: "person", person: user.person }, authorName: user.name, state: "draft",
				anchor: { path, side: "new", line: page, endLine: page, quote: [""], machine: at.machine, root: at.folder,
					range: { from: "source", to: "source" }, region: { page, left: 0, right: 5000, top: 0, bottom: 5000, hash } },
				body: `Page ${page}`, snapshot: data,
			}, ctx), context);
			ids.push(comment);
		}
		const restarted = await server.restart(context);
		t.after(() => restarted.close(context));
		const as = async (role, fn) => {
			const member = await person(restarted, { name: role, in: [session], role }, context);
			const client = await restarted.client(member, context);
			return client.root(async (ctx) => fn(await ctx.get(local.Vcs, { session }), ctx), context);
		};
		const thread = ids[0];
		await as("viewer", async (review, ctx) => {
			assert.equal((await review.preview({ thread }, ctx)).data, images[0]);
			assert.deepEqual((await review.list({}, ctx)).page, []);
			await assert.rejects(review.region({ thread }, ctx));
			await assert.rejects(review.retrySend({ comment: thread, body: "Edited by a collaborator" }, ctx));
			await assert.rejects(review.edit({ comment: thread, body: "not allowed" }, ctx));
			await assert.rejects(review.remove({ comment: thread }, ctx));
		});
		await as("editor", async (review, ctx) => {
			await review.edit({ comment: thread, body: "Edited by a collaborator" }, ctx);
		});
		await as("participant", async (review, ctx) => {
			await assert.rejects(review.edit({ comment: thread, body: "not allowed" }, ctx));
			await assert.rejects(review.retrySend({ comment: thread, body: "Edited by a collaborator" }, ctx));
			await assert.rejects(review.region({ thread }, ctx));
		});
		const client = await restarted.client(user, context);
		await client.root(async ctx => {
			const review = await ctx.get(local.Vcs, { session });
			await assert.rejects(review.retrySend({ comment: thread, body: "Page 1" }, ctx));
			await review.retrySend({ comment: thread, body: "Edited by a collaborator" }, ctx);
			await assert.rejects(review.retrySend({ comment: thread, body: "Edited by a collaborator" }, ctx));
			await assert.rejects(review.region({ thread: ids[1] }, ctx));
			await review.retrySend({ comment: ids[1], body: "Page 2" }, ctx);
		}, context);
		await as("participant", async (review, ctx) => {
			assert.equal((await review.list({ thread }, ctx)).page[0].body, "Edited by a collaborator");
			await assert.rejects(review.resolve({ comment: thread, resolved: true }, ctx));
			const reply = await review.reply({ comment: thread, body: "Shared reply" }, ctx);
			assert.ok(!reply.pending);
			assert.equal((await review.list({ thread }, ctx)).page[0].comment, reply.comment);
		});
		await as("editor", async (review, ctx) => {
			for (const [i, id] of ids.entries()) {
				for (const resolved of [true, false]) {
					await review.resolve({ comment: id, resolved }, ctx);
					assert.equal((await review.region({ thread: id }, ctx)).data, images[i]);
				}
			}
			await review.remove({ comment: thread }, ctx);
			await assert.rejects(review.preview({ thread }, ctx));
		});
		assert.deepEqual(restarted.errors, []);
	},
);
