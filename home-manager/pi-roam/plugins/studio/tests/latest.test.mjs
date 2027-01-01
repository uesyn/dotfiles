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
test("Latest RPC: session binding, displayed version, undo, moving HEAD and independent commit reviews", async (t) => {
	const server = await testServer({ plugins: [await subset(t, ["changes", "viewers"])] }, ctx);
	t.after(() => server.close(ctx));
	const user = await owner(server, ctx);
	const folder = join(server.home, "repo");
	await mkdir(folder);
	const path = "a.txt",
		file = join(folder, path),
		git = fixtureGit(folder);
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
	// A configured folder alone is not enough: review needs a Git working tree.
	await client.root(async (c) => {
		const api = await c.get(Latest, { session });
		await assert.rejects(api.scan({ at }, c), /Git working tree/);
	}, ctx);
	git("init", "-q");
	await writeFile(file, "A\n");
	git("add", path);
	git("commit", "-qm", "A");
	const base = git("rev-parse", "HEAD");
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
		// The same path can have two different reviewed contents at once.
		const other = "new.txt";
		const freshFile = join(folder, other);
		const added = { at, path: other, epoch: first.epoch, expected: 0 };
		const staged = { ...added, comparison: "staged" };
		const inspect = async (comparison) => (await api.scan({ at, comparison }, c)).rows;
		await writeFile(freshFile, "new");
		assert.equal((await scan()).rows[0].status, "untracked");
		for (const comparison of ["tracked", "staged"]) {
			assert.deepEqual(await inspect(comparison), []);
			await assert.rejects(api.open({ ...added, comparison, view: "other" }, c));
		}
		const u = await api.open({ ...added, view: "other" }, c);
		assert.equal(u.before.kind, "deleted");
		const selection = { at, path: other, range: { from: base, to: u.stamp }, side: "new", line: 1, quote: ["new"] };
		assert.equal(await api.verify(selection, c), folder);
		await api.confirm({ ...added, display: u.display }, c);
		git("add", other);
		assert.equal((await inspect("tracked"))[0].state, "reviewed");
		assert.equal(await api.verify(selection, c), folder);
		const index = await api.open({ ...staged, view: "staged" }, c);
		await assert.rejects(api.confirm({ ...added, display: index.display }, c));
		await writeFile(freshFile, "working");
		assert.equal((await scan()).rows[0].state, "again");
		await assert.rejects(api.verify(selection, c));
		assert.equal(await api.verify({ ...selection, range: { from: base, to: index.stamp } }, c), folder);
		await api.confirm({ ...staged, display: index.display }, c);
		const current = await api.open({ ...added, expected: 1, view: "latest" }, c);
		await api.confirm({ ...added, expected: 1, display: current.display }, c);
		assert.equal((await inspect("staged"))[0].state, "reviewed");
		assert.equal((await scan()).rows[0].state, "reviewed");
		const old = await api.open({ ...staged, expected: 1, view: "staged" }, c);
		git("add", other);
		await assert.rejects(api.confirm({ ...staged, expected: 1, display: old.display }, c));
		assert.equal((await inspect("staged"))[0].state, "again");
		git("reset", "-q", "HEAD", "--", other);
		assert.equal((await scan()).rows[0].state, "reviewed");
		const ignored = await api.open({ ...added, expected: 2, view: "latest" }, c);
		await writeFile(join(folder, ".git/info/exclude"), other);
		await assert.rejects(api.confirm({ ...added, expected: 2, display: ignored.display }, c));
		assert.deepEqual((await scan()).rows, []);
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
		assert.equal((await scan()).rows[0].state, "again");
		await api.undo({ ...target, expected: 1 }, c);
		const previous = await api.open({ ...target, expected: 2, view: "previous" }, c);
		git("commit", "-qam", "D");
		await writeFile(file, "E\n");
		git("commit", "-qam", "E");
		await writeFile(file, "D\n");
		// Identical working bytes, different old side. Reject even before rescan.
		await assert.rejects(api.confirm({ ...target, expected: 2, display: previous.display }, c));
		const moved = await scan();
		assert.notEqual(moved.epoch, first.epoch);
		assert.equal(moved.rows[0].state, "new");
		const commits = await api.history({ at }, c);
		const comparison = commits[1].id;
		const selected = () => api.scan({ at, comparison }, c);
		const d = await selected();
		const request = { at, comparison, epoch: d.epoch, path, expected: 0 };
		const diff = await api.open({ ...request, view: "commit" }, c);
		assert.equal(diff.before.text, "A\n");
		assert.equal(diff.current.text, "D\n");
		assert.equal(await api.verify({ ...check, range: { from: comparison, to: diff.stamp }, quote: ["D"] }, c), folder);
		await assert.rejects(api.confirm({ ...request, comparison: base, display: diff.display }, c));
		await api.confirm({ ...request, display: diff.display }, c);
		const root = await api.scan({ at, comparison: base }, c);
		assert.equal(root.rows[0].state, "new");
		const initial = await api.open({ ...request, comparison: base, epoch: root.epoch, view: "root" }, c);
		assert.equal(initial.before.kind, "deleted");
		assert.equal(initial.current.text, "A\n");
		git("commit", "-qam", "D again");
		assert.deepEqual((await scan()).rows, []);
		assert.equal((await selected()).rows[0].state, "reviewed");
		await api.undo({ ...request, expected: 1 }, c);
		assert.equal((await selected()).rows[0].state, "new");
	}, ctx);
	assert.deepEqual(server.errors, []);
});
