import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Latest } from "../review-sdk/latest.ts";
import { fixtureGit, subset } from "./review.mjs";
test("Latest RPC: session binding, displayed version, undo, changed files and private base", async (t) => {
	const server = await testServer({ plugins: [await subset(t, ["changes", "viewers"])] }, ctx);
	t.after(() => server.close(ctx));
	const user = await owner(server, ctx);
	const folder = join(server.home, "repo");
	await mkdir(folder);
	const path = "a.txt",
		file = join(folder, path),
		git = fixtureGit(folder);
	git("init", "-q");
	await writeFile(file, "A\n");
	git("add", path);
	git("commit", "-qm", "A");
	const base = git("rev-parse", "HEAD");
	const { session, at } = await server.host.root(async (c) => {
		const machine = (await c.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const things = await c.get(Things, {});
		const at = { machine, folder };
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: await things.pi({}, c),
				name: "Review",
				input: { model: null, location: { kind: "folder", location: at } },
				by: { kind: "person", person: user.person },
			},
			c,
		);
		return { session: sessionOf(workspace), at };
	}, ctx);
	const client = await server.client(user, ctx);
	const viewer = await server.client(await person(server, { name: "reader", in: [session], role: "viewer" }, ctx), ctx);
	await viewer.root(async (c) => {
		const api = await c.get(Latest, { session });
		await assert.rejects(api.scan({ at }, c));
	}, ctx);
	await client.root(async (c) => {
		const api = await c.get(Latest, { session });
		const scan = () => api.scan({ at }, c);
		await assert.rejects(api.scan({ at: { ...at, folder: server.home } }, c));
		const first = await scan();
		assert.equal(first.base, base);
		assert.deepEqual(first.rows, []);
		await writeFile(file, "B\n");
		const target = { at, epoch: first.epoch, path, expected: 0 };
		const open = () => api.open({ ...target, view: "one" }, c);
		const b = await open();
		assert.equal(b.before.text, "A\n");
		assert.equal(b.current.text, "B\n");
		const check = { at, path, range: { from: base, to: b.stamp }, side: "new", line: 1, quote: ["B"] };
		assert.equal(await api.verify(check, c), folder);
		await assert.rejects(api.verify({ ...check, quote: ["A"] }, c));
		await writeFile(file, "C\n");
		await assert.rejects(api.confirm({ ...target, display: b.display }, c));
		await assert.rejects(api.verify(check, c));
		assert.equal((await scan()).rows[0].state, "new");
		const fresh = await open();
		await api.confirm({ ...target, display: fresh.display }, c);
		assert.equal((await scan()).rows[0].state, "reviewed");
		await writeFile(file, "D\n");
		git("commit", "-qam", "D");
		assert.equal((await scan()).rows[0].state, "again");
		await api.undo({ ...target, expected: 1 }, c);
		assert.equal((await scan()).rows[0].state, "new");
		const commits = await api.history({ at }, c);
		assert.equal(commits[1].id, base);
		const change = { at, epoch: first.epoch, base: commits[0].id };
		assert.equal((await api.count(change, c)).count, 0);
		await api.change(change, c);
		await assert.rejects(api.change(change, c));
		assert.deepEqual((await scan()).rows, []);
	}, ctx);
	assert.deepEqual(server.errors, []);
});
