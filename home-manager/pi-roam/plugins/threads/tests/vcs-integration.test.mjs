import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Deliveries, reviewKey } from "../send.ts";
import { CommentsStore, serveStore } from "../store.ts";
import * as standard from "@earendil-works/pi-roam/v1/vcs";
import * as local from "../contract.ts";

const root = resolve(import.meta.dirname, "..");
async function fixture(t, leaveOut = []) {
	const server = await testServer({ plugins: [root], leaveOut }, context);
	t.after(() => server.close(context));
	const user = await owner(server, context);
	const { session, machine } = await server.host.root(async (ctx) => {
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: await things.pi({}, ctx),
				name: "Review test",
				input: { model: null, location: null },
				by: { kind: "person", person: user.person },
			},
			ctx,
		);
		return { machine, session: sessionOf(workspace) };
	}, context);
	const client = await server.client(user, context);
	const run = (fn) => client.root(async (ctx) => fn(await ctx.get(local.Vcs, { session }), ctx), context);
	return { server, session, run, at: { machine, folder: server.home } };
}
test("Threads renames the review API without changing stored identities", () => {
	assert.equal(local.REVIEW_TOOLS, "local__threads__tools");
	assert.equal(local.Vcs.name, "local.threads.review");
	assert.equal(local.ReviewComments.kind, "local.code-threads.comments");
	assert.equal(local.ReviewToolsKind.name, "local.code-threads.tools");
	// The store contract, not just the individual table names, determines which rows are opened.
	assert.equal(CommentsStore.name, "local.code-threads.store");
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
	assert.deepEqual(tables.sort(), ["local.code-threads.comments", "local.code-threads.crops"]);
});

test("Threads reads the standard Git backend through its own RPC", { timeout: 45000 }, async (t) => {
	const { run, at, server, session } = await fixture(t);
	const { comment } = await run(async (review, ctx) => {
		assert.equal((await review.stack({ at }, ctx)).kind, "none");
		const cwd = join(at.folder, "repo");
		await mkdir(cwd);
		const git = (...args) =>
			execFileSync(
				"git",
				["-c", "user.name=Demo", "-c", "user.email=demo@example.org", "-c", "commit.gpgsign=false", ...args],
				{
					cwd,
					encoding: "utf8",
					env: {
						PATH: process.env.PATH,
						HOME: at.folder,
						GIT_CONFIG_NOSYSTEM: "1",
						GIT_CONFIG_GLOBAL: "/dev/null",
					},
				},
			).trim();
		git("init", "-q", "-b", "main");
		const path = "demo.ts";
		await writeFile(join(cwd, path), "const a=1;\n");
		git("add", path);
		git("commit", "-qm", "base");
		git("checkout", "-qb", "topic");
		await writeFile(join(cwd, path), "const a=2;\n");
		git("commit", "-qam", "second");
		const revision = git("rev-parse", "HEAD");
		await writeFile(join(cwd, path), "const a=3;\n");
		const location = { ...at, folder: cwd };
		const result = await review.stack({ at: location }, ctx);
		assert.equal(result.kind, "repository");
		assert.equal(result.stack.backend, "git");
		const working = result.stack.revisions.find((r) => r.kind === "working").revision;
		for (const [id, n] of [
			[revision, 2],
			[working, 3],
		]) {
			const query = { at: location, range: { from: id, to: id } };
			const changes = await review.files(query, ctx);
			assert.deepEqual(
				changes.files.map((f) => f.path),
				[path],
			);
			const patch = await review.patch({ ...query, path }, ctx);
			assert.ok(patch.text.includes(`-const a=${n - 1};`));
			assert.ok(patch.text.includes(`+const a=${n};`));
		}
		return review.comment(
			{
				at: location,
				anchor: {
					path,
					range: { from: working, to: working },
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
	const draft = await server.host.root(
		async (ctx) => (await ctx.get(CommentsStore, {})).get({ session, comment }, ctx),
		context,
	);
	assert.equal(draft.state, "draft");
	assert.equal(draft.anchor.side, "old");
	assert.deepEqual(draft.anchor.quote, ["const a=2;"]);
	assert.deepEqual(server.errors, []);
});

test("repository responses use upstream schemas, not independent copies", () => {
	for (const name of [
		"StackRead",
		"Stack",
		"Revision",
		"ChangedFile",
		"ChangedFiles",
		"VcsRange",
		"FilePatch",
		"RepoPath",
	]) {
		assert.ok(standard[name], name);
		assert.equal(local[name], standard[name], name);
	}
});

test(
	"extensionless files can be read and their source drafts survive restart without pi.git",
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
			await assert.rejects(review.stack({ at }, ctx), /no backend|no version control/i);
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
		const saved = await restarted.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).get({ session, comment }, ctx),
			context,
		);
		assert.equal(saved.state, "draft");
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
		["a", "b"],
		async () => {
			sends++;
		},
		async () => {
			await gate.promise;
			if (++attempts === 1) throw new Error("interrupted store write");
			published = true;
		},
	);
	const reading = deliveries.wait("session", "b", context).then(() => published);
	await assert.rejects(
		deliveries.send(
			"session",
			["a"],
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
	await assert.rejects(deliveries.send("s", ["a", "b"], submit, fail, "review"), /publish only/);
	assert.throws(() => deliveries.assertIdle("s", "b"), /Already delivered/);
	await assert.rejects(deliveries.send("s", ["a", "c"], submit, fail), /separately/);
	await assert.rejects(deliveries.send("s", ["a"], submit, fail, "new"), /separately/);
	await assert.rejects(
		deliveries.send(
			"s",
			["a"],
			async () => {
				throw new Error("not yours");
			},
			fail,
		),
		/not yours/,
	);
	await deliveries.send("s", ["b", "a"], submit, async () => {});
	deliveries.assertIdle("s", "a");
	assert.equal(checks, 2);
	assert.equal(sends, 1);
});

test("the fallback session input key survives reopening but changes with the payload", () => {
	const rows = [{ comment: "a", body: "question" }];
	const key = reviewKey(rows, "review");
	assert.equal(reviewKey(structuredClone(rows), "review"), key);
	assert.notEqual(reviewKey(rows, "new"), key);
	assert.notEqual(reviewKey([{ ...rows[0], body: "edited" }], "review"), key);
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
		["reply"],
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
				deliveries.send(session, ["a"], async () => {}, fail),
				/publish only/,
			),
		),
	);
	await assert.rejects(deliveries.clear("s", fail), /offline/);
	assert.throws(() => deliveries.assertIdle("s", "a"), /Already delivered/);
	const gate = Promise.withResolvers();
	const clearing = deliveries.clear("s", () => gate.promise);
	await assert.rejects(deliveries.send("s", ["a"], fail, fail), /being cleared/);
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
		["a"],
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
	"saved crops survive restart and a multi-region send; only the owner can preview drafts",
	{ timeout: 45000 },
	async (t) => {
		const { server, run, at, session } = await fixture(t);
		const path = "scans.pdf";
		const bytes = Buffer.alloc(1024 * 1024 + 3);
		await writeFile(join(at.folder, path), bytes);
		const hash = createHash("sha256").update(bytes).digest("hex");
		// The store treats JPEG bytes as opaque. Browser tests exercise decoding.
		const images = ["/9j/Af/Z", "/9j/Av/Z"];
		const ids = [];
		for (const [i, data] of images.entries()) {
			const page = i + 1;
			const { comment } = await run((review, ctx) =>
				review.source(
					{
						machine: at.machine,
						root: at.folder,
						anchor: { path, side: "new", line: page, endLine: page, quote: [""] },
						body: `Page ${page}`,
						selection: { region: { page, left: 0, right: 5000, top: 0, bottom: 5000, hash }, data },
					},
					ctx,
				),
			);
			ids.push(comment);
		}
		const restarted = await server.restart(context);
		t.after(() => restarted.close(context));
		const client = await restarted.client(await owner(restarted, context), context);
		await client.root(async (ctx) => {
			const review = await ctx.get(local.Vcs, { session });
			const thread = ids[0];
			assert.equal((await review.preview({ thread }, ctx)).data, images[0]);
			await assert.rejects(review.region({ thread }, ctx));
			await restarted.host.root(async (root) => {
				const store = await root.get(CommentsStore, {});
				await assert.rejects(store.region({ session, thread, viewer: "other" }, root));
			}, context);
			await assert.rejects(review.send({ ids: [thread, thread], requestId: "duplicate" }, ctx));
			await assert.rejects(review.region({ thread }, ctx));
			await review.send({ ids }, ctx);
			for (const [i, id] of ids.entries()) {
				for (const resolved of [true, false]) {
					await review.resolve({ comment: id, resolved }, ctx);
					assert.equal((await review.region({ thread: id }, ctx)).data, images[i]);
				}
			}
		}, context);
		assert.deepEqual(restarted.errors, []);
	},
);
