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
import { CommentsStore } from "../store.ts";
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
test("Code Threads reads the standard Git backend through its own RPC", { timeout: 45000 }, async (t) => {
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

test("extensionless files can be read and their source drafts survive restart without pi.git", { timeout: 45000 }, async (t) => {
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
});
