import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, truncate, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Latest, REVIEW_PAGE_BYTES, REVIEW_PAGE_LINES } from "../review-sdk/latest.ts";
import { pagePatch } from "../plugins/changes/lines.ts";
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
		// A list click confirms only the scanned version, without opening a diff.
		const direct = { at, path: "check.txt", epoch: first.epoch, expected: 0 };
		await writeFile(join(folder, direct.path), "checkbox\n");
		const listed = (await scan()).rows[0];
		await writeFile(join(folder, direct.path), "changed\n");
		await assert.rejects(api.markListed({ ...direct, stamp: listed.stamp }, c));
		const changed = (await scan()).rows[0];
		assert.equal(changed.state, "new");
		await api.markListed({ ...direct, stamp: changed.stamp }, c);
		assert.equal((await scan()).rows[0].state, "reviewed");
		await assert.rejects(api.markListed({ ...direct, stamp: changed.stamp }, c));
		await writeFile(join(folder, direct.path), "changed again\n");
		assert.equal((await scan()).rows[0].state, "again");
		// A batch pins its membership and skips stale rows independently.
		await writeFile(file, "before confirmation\n");
		const rows = (await scan()).rows.map(({ path, generation, stamp }) => ({ path, expected: generation, stamp }));
		const batch = { at, epoch: first.epoch, rows };
		await writeFile(file, "after confirmation\n");
		assert.equal(await api.markBatch(batch, c), 1);
		assert.deepEqual((await scan()).rows.map((r) => [r.path, r.state]), [[path, "new"], [direct.path, "reviewed"]]);
		assert.equal(await api.markBatch(batch, c), 0);
		await writeFile(file, "A\n");
		await unlink(join(folder, direct.path));
		// The same path can have two different reviewed contents at once.
		const other = "new.txt";
		const freshFile = join(folder, other);
		const added = { at, path: other, epoch: first.epoch, expected: 0 };
		const staged = { ...added, comparison: "staged" };
		const inspect = async (comparison) => (await api.scan({ at, comparison }, c)).rows;
		const largeTarget = { ...added, path: "large.txt" };
		const largeFile = join(folder, largeTarget.path);
		// Exercise the preview transport and confirmation before Git tracks the file.
		const large = ("x".repeat(63) + "\n").repeat(164000);
		await writeFile(largeFile, large + "last");
		assert.equal((await scan()).rows[0].state, "new");
		const openLarge = (args = {}) => api.open({ ...largeTarget, view: "large", ...args }, c);
		const preview = await openLarge();
		const pageLines = Math.floor(REVIEW_PAGE_BYTES / 65); // '+' and 64 bytes, including LF
		assert.equal(preview.current.text, large.slice(0, pageLines * 64));
		assert.equal(preview.total, 164001);
		assert.equal(preview.size, large.length + 4);
		assert.equal(preview.ops, "+".repeat(pageLines));
		assert.deepEqual(preview.next, { line: pageLines + 1, column: 0 });
		const hit = await openLarge({ ifNoneMatch: preview.etag });
		assert.ok(hit.unchanged);
		assert.equal(hit.current.text, "");
		const last = await openLarge({ cursor: { line: 164001, column: 0 }, ifNoneMatch: preview.etag });
		assert.equal(last.current.text, "last");
		assert.equal(last.stamp, preview.stamp);
		assert.equal(last.next, undefined);
		const anchor = { at, path: largeTarget.path, range: { from: base, to: last.stamp }, side: "new", line: 164001, quote: ["last"] };
		assert.equal(await api.verify(anchor, c), folder);
		await writeFile(largeFile, large + "edit");
		await assert.rejects(api.confirm({ ...largeTarget, display: last.display }, c));
		await assert.rejects(api.verify(anchor, c));
		const edited = await openLarge({ ifNoneMatch: preview.etag });
		assert.equal(edited.unchanged, false);
		await api.confirm({ ...largeTarget, display: edited.display }, c);
		assert.equal((await scan()).rows[0].state, "reviewed");
		await writeFile(largeFile, large + "last");
		assert.equal((await scan()).rows[0].state, "again");
		await truncate(largeFile, 300 * 1024 * 1024 + 1);
		assert.equal((await scan()).rows[0].overLimit, true);
		await unlink(largeFile);
		// Short lines reach the line budget before the byte budget.
		await writeFile(freshFile, "\n".repeat(REVIEW_PAGE_LINES + 1));
		const dense = await api.open({ ...added, view: "dense" }, c);
		assert.equal(dense.ops.length, REVIEW_PAGE_LINES);
		assert.deepEqual(dense.next, { line: REVIEW_PAGE_LINES + 1, column: 0 });
		const tail = await api.open({ ...added, view: "dense", cursor: dense.next }, c);
		assert.equal(tail.current.text, "\n");
		assert.equal(tail.next, undefined);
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
		const partial = (await scan()).rows[0];
		assert.equal(partial.stage, "partial");
		assert.equal(partial.index.stamp, index.stamp);
		assert.equal(partial.index.state, "new");
		await api.confirm({ ...staged, display: index.display }, c);
		const marked = (await scan()).rows[0];
		assert.equal(marked.index.state, "reviewed");
		assert.equal(marked.state, "again");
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
		// The displayed diff row is not the source line used for a comment.
		await writeFile(file, "added\n".repeat(1000) + "D\n");
		const shifted = await api.open({ ...target, epoch: (await scan()).epoch, view: "shifted", cursor: { line: 1001, column: 0 } }, c);
		assert.equal(shifted.oldStart, 1);
		assert.equal(shifted.newStart, 1001);
		assert.equal(shifted.ops, "=");
		const range = { from: git("rev-parse", "HEAD"), to: shifted.stamp };
		assert.equal(await api.verify({ ...check, range, side: "old", line: 1, quote: ["D"] }, c), folder);
		assert.equal(await api.verify({ ...check, range, side: "new", line: 1001, quote: ["D"] }, c), folder);
		await assert.rejects(api.verify({ ...check, range, side: "new", line: 1, quote: ["D"] }, c));
		assert.equal((await selected()).rows[0].state, "reviewed");
		await api.undo({ ...request, expected: 1 }, c);
		assert.equal((await selected()).rows[0].state, "new");

		// A gap larger than a page must not hide the next change. The insertion
		// shifts the new-side coordinates but not those on the old side.
		const lines = Array.from({ length: 40000 }, (_, i) => `line ${i + 1}\n`);
		await writeFile(file, lines.join(""));
		git("commit", "-qam", "context");
		lines[39989] = "changed\n";
		lines.splice(10, 0, "inserted\n");
		await writeFile(file, lines.join(""));
		const epoch = (await scan()).epoch;
		const compact = (context, line = 1) => api.open({ ...target, epoch, view: "context", cursor: { line, column: 0, context } }, c);
		const folded = await compact([]);
		assert.equal(folded.next, undefined);
		assert.equal(folded.ops, "===+======!===");
		assert.equal(folded.current.text, lines.slice(7, 14).join("") + lines.slice(39987, 39994).join(""));
		assert.deepEqual(folded.gaps.map(g => g.count), [7, 39973, 7]);
		const { patch, additions, deletions } = pagePatch(folded);
		assert.equal(additions, 2);
		assert.equal(deletions, 1);
		assert.equal(patch.rows.find(r => r.text === "changed").new, 39991);
		assert.equal(patch.rows.find(r => r.text === "line 39990").old, 39990);
		const id = folded.gaps[1].id;
		const revealed = await compact([{ id, down: 20, up: 20 }]);
		assert.equal(revealed.current.text, lines.slice(7, 34).join("") + lines.slice(39967, 39994).join(""));
		assert.equal(revealed.stamp, folded.stamp);
		assert.notEqual(revealed.etag, folded.etag);
		const revealedRange = { from: git("rev-parse", "HEAD"), to: revealed.stamp };
		const quote = { ...check, range: revealedRange, line: 34, quote: ["line 33"] };
		assert.equal(await api.verify(quote, c), folder);
		assert.equal(await api.verify({ ...quote, side: "old", line: 33 }, c), folder);
		const merged = await compact([{ id, down: 39973, up: 0 }]);
		assert.ok(merged.next);
		const rest = await compact([{ id, down: 39973, up: 0 }], merged.next.line);
		assert.equal(merged.current.text + rest.current.text, lines.slice(7, -7).join(""));
		assert.equal(rest.next, undefined);
		// Nearby changes share a single context block. A newly edited file cannot
		// validate quotes or issue confirmations against the old compact page.
		lines[14] = "nearby\n";
		await writeFile(file, lines.join(""));
		await assert.rejects(api.verify(quote, c));
		await assert.rejects(api.confirm({ ...target, epoch, display: rest.display }, c));
		assert.ok((await compact([])).ops.startsWith("===+===!==="));

		// Keep the same HEAD and bytes while the index becomes unmerged.
		// The old ticket and a frozen batch must both refuse this path.
		const before = (await scan()).rows.find((row) => row.path === path);
		const live = { at, epoch, path, expected: before.generation };
		const ticket = await api.open({ ...live, view: "pre-merge" }, c);
		git("read-tree", "-i", "-m", base, "HEAD", comparison);
		assert.ok(git("ls-files", "-u", "--", path));
		await assert.rejects(api.confirm({ ...live, display: ticket.display }, c));
		await assert.rejects(api.markListed({ ...live, stamp: before.stamp }, c));
		assert.equal(await api.markBatch({ at, epoch, rows: [{ path, expected: live.expected, stamp: before.stamp }] }, c), 0);
		const conflict = await api.open({ ...live, view: "unmerged" }, c);
		assert.equal(conflict.current.text, ticket.current.text);
		assert.notEqual(conflict.stamp, ticket.stamp);
		const conflictAnchor = {
			...check, range: { from: revealedRange.from, to: conflict.stamp },
			side: "new", line: 11, quote: ["inserted", "line 11"],
		};
		assert.equal(await api.verify(conflictAnchor, c), folder);
		assert.equal(await api.verify({ ...conflictAnchor, side: "old", quote: ["line 11"] }, c), folder);
		await assert.rejects(api.verify({ ...conflictAnchor, quote: ["wrong"] }, c));
		await assert.rejects(api.verify({ ...conflictAnchor, range: { ...conflictAnchor.range, to: ticket.stamp } }, c));
		// An edit outside the selected lines also invalidates the frozen diff.
		await writeFile(file, lines.join("") + "changed elsewhere\n");
		await assert.rejects(api.verify(conflictAnchor, c));
		await writeFile(file, lines.join(""));
		await assert.rejects(api.confirm({ ...live, display: conflict.display }, c));
		git("reset", "-q", "HEAD", "--", path);
		await assert.rejects(api.verify(conflictAnchor, c));
		await assert.rejects(api.confirm({ ...live, display: conflict.display }, c));
		assert.equal((await scan()).rows.find((row) => row.path === path).state, "new");
	}, ctx);
	assert.deepEqual(server.errors, []);
});
