import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things, makeWorkspace } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Personal } from "../plugins/changes/personal.ts";
import { subset, fixtureGit } from "./review.mjs";
import { latestRange, confirmLatest, stamp } from "../plugins/changes/latest.ts";
import { snapshotVersion } from "../plugins/changes/version.ts";
import { chmod, mkdir, readFile, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { machineCall } from "../plugins/changes/machine.ts";
import { REVIEW_PAGE_BYTES, REVIEW_PAGE_LINES } from "../review-sdk/latest.ts";
import { pageLines } from "../plugins/changes/lines.ts";
import { remote } from "./review-machines/remote.mjs";

test("personal range: first open wins, stale views fail and only my progress resets", async (t) => {
	let server = await testServer({ plugins: [await subset(t, ["changes", "viewers"])] }, ctx);
	t.after(() => server.close(ctx));
	const user = await owner(server, ctx);
	const session = await server.host.root(async (c) => {
		const things = await c.get(Things, {});
		return sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: await things.pi({}, c),
						name: "Review",
						input: { model: null, location: null },
						by: { kind: "person", person: user.person },
					},
					c,
				)
			).workspace,
		);
	}, ctx);
	const peer = await person(server, { name: "reviewer", in: [session], role: "editor" }, ctx);
	const machine = await server.host.root(
		async (c) => (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
		ctx,
	);
	const a = { session, person: user.person, machine, worktree: "w", folder: server.home };
	const b = { ...a, person: peer.person };
	const run = (owner, method, args = {}) =>
		server.host.root(async (c) => (await c.get(Personal, {}))[method]({ owner, ...args }, c), ctx);
	const remove = (subject) => server.host.root(async (c) => (await c.get(Personal, {})).remove(subject, c), ctx);
	const base = "a".repeat(40),
		next = "b".repeat(40);
	assert.equal(await run(a, "select", { base: "HEAD" }), null);
	const [first, second] = await Promise.all([run(a, "select", { base }), run(a, "select", { base: next })]);
	assert.deepEqual(first, second);
	const other = await run(b, "select", { base });
	const mark = { path: "file", expected: 0, version: { kind: "deleted" } };
	assert.equal(await run(a, "mark", { ...mark, epoch: other.epoch }), false);
	for (const [o, r] of [
		[a, first],
		[b, other],
	])
		assert.equal(await run(o, "mark", { ...mark, epoch: r.epoch }), true);
	assert.deepEqual(await run(a, "select", { base: first.base, expected: first.epoch }), first);
	assert.equal((await run(a, "read")).marks.length, 1);
	const changed = await run(a, "select", { base: first.base === base ? next : base, expected: first.epoch });
	assert.notEqual(changed.epoch, first.epoch);
	assert.equal(await run(a, "select", { base, expected: first.epoch }), null);
	const back = await run(a, "select", { base: first.base, expected: changed.epoch });
	assert.notEqual(back.epoch, first.epoch);
	assert.equal(await run(a, "mark", { ...mark, epoch: first.epoch }), false);
	server = await server.restart(ctx);
	assert.deepEqual(await run(a, "read"), { range: back, marks: [] });
	assert.equal((await run(b, "read")).marks.length, 1);
	assert.equal(await run(b, "mark", { ...mark, epoch: other.epoch, expected: 1, version: null }), true);
	assert.equal(await run(b, "mark", { ...mark, epoch: other.epoch }), false);
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "work");
	await mkdir(root);
	const git = fixtureGit(root);
	git("init", "-q");
	const file = join(root, "tracked");
	await writeFile(file, "A");
	git("add", ".");
	git("commit", "-qm", "A");
	await server.host.root(async (c) => {
		const access = {
			owner: { ...a, folder: root },
			store: await c.get(Personal, {}),
			on: host,
			root,
			check: async () => {},
		};
		const outside = { ...access, owner: { ...access.owner, folder: host.home } };
		assert.equal(await latestRange(outside, c), undefined);
		const initial = await latestRange(access, c);
		const alias = join(host.home, "alias");
		await symlink(root, alias, "dir");
		const linked = { ...access, owner: { ...access.owner, folder: alias } };
		assert.deepEqual((await latestRange(linked, c)).range, initial.range);
		assert.equal(initial.files.length, 0);
		await writeFile(file, "B");
		git("commit", "--allow-empty", "-qm", "next");
		const changed = await latestRange(access, c);
		assert.notEqual(changed.range.epoch, initial.range.epoch);
		assert.notEqual(changed.head, initial.head);
		const version = snapshotVersion({ kind: "file", text: "B", executable: false });
		const ticket = {
			path: "tracked",
			epoch: changed.range.epoch,
			expected: 0,
			comparison: "latest",
			stamp: stamp(version, "latest"),
		};
		await writeFile(file, "C");
		assert.equal(await confirmLatest(access, ticket, c), false);
		await writeFile(file, "B");
		// Agent edits after the final machine read, during the authority check.
		// Only the observed B may be recorded. A later scan must not treat C as B.
		const racing = { ...access, check: () => writeFile(file, "C") };
		assert.equal(await confirmLatest(racing, ticket, c), true);
		const after = await latestRange(access, c);
		assert.deepEqual(after.files[0].mark.version, version);
		assert.equal(await readFile(file, "utf8"), "C");
		await writeFile(file, "B");
		assert.equal((await latestRange(access, c)).files[0].mark.generation, 1);
		git("commit", "-qam", "B");
		const reset = await latestRange(access, c);
		assert.equal(reset.files.length, 0);
		assert.equal(await confirmLatest(access, ticket, c), false);
	}, ctx);
	await remove({ person: peer.person });
	assert.equal(await run(b, "read"), null);
	assert.equal(await run(b, "select", { base }), null);
	assert.deepEqual((await run(a, "read")).range, back);
	// Archive is reversible. Only permanent removal should revoke this epoch.
	const parent = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
	const client = await server.client(user, ctx);
	await client.root(async (c) => {
		const move = withTicks(await c.get(Workspace, { workspace: parent }), "move");
		await move.archiveWorkspace({ workspace: session, archived: true }, c);
		assert.deepEqual((await run(a, "read")).range, back);
		await move.removeWorkspace({ workspace: session }, c);
	}, ctx);
	for (let n = 0; n < 100 && (await run(a, "read")); n++) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(await run(a, "read"), null);
	assert.equal(await run(a, "select", { base }), null);
	assert.deepEqual(server.errors, []);
});

test("Latest: scoped tracked net changes, follows HEAD, no untracked replacement reads", async (t) => {
	const r = await remote(t, "local");
	const host = r.testHost(),
		root = join(host.home, "repo"),
		folder = join(root, "src");
	await mkdir(folder, { recursive: true });
	const git = fixtureGit(root);
	const latest = (args) => machineCall(host, root, "", { kind: "latest", folder, ...args }, ctx);
	git("init", "-q");
	await assert.rejects(latest({}));
	const put = (path, body) => writeFile(join(root, path), body);
	for (const path of ["outside", "src/change", "src/cancel", "src/remove", "src/deleted"]) await put(path, "original");
	git("add", ".");
	git("commit", "-qm", "start");
	// Forcing a stat mismatch without a content change used to make git diff
	// replace the original index even with --no-optional-locks.
	const indexPath = join(root, ".git/index");
	const identity = async () => {
		const s = await stat(indexPath, { bigint: true });
		return [s.dev, s.ino, s.ctimeNs, await readFile(indexPath)];
	};
	const original = await identity();
	await utimes(join(folder, "change"), 1, 1);
	const { base, files } = await latest({ observe: true });
	assert.deepEqual(await identity(), original);
	// numstat reports two zero counts for a mode-only edit. It is not a revert.
	await chmod(join(folder, "change"), 0o755);
	const mode = await latest({ base, observe: true });
	assert.equal(mode.files[0].version.executable, true);
	await chmod(join(folder, "change"), 0o644);
	assert.deepEqual(await identity(), original);
	assert.deepEqual(files, []);
	for (const path of ["outside", "src/change", "src/cancel", "src/added #1"]) await put(path, "staged");
	git("add", ".");
	git("rm", "--cached", "-q", "src/remove");
	await put("src/change", "working");
	await put("src/cancel", "original");
	await put("src/untracked", "hidden");
	await unlink(join(folder, "deleted"));
	const index = () => readFile(join(root, ".git/index"));
	const before = await index();
	const all = await latest({ base, observe: true });
	assert.deepEqual(all.files.filter((f) => f.status === "untracked").map((f) => f.path), ["src/untracked"]);
	assert.equal(all.files.filter((f) => f.path === "src/remove").length, 1);
	assert.equal((await latest({ base, path: "src/untracked" })).preview.current.text, "hidden");
	const staged = (args) => latest({ base, comparison: "staged", ...args });
	const indexed = await staged({ observe: true });
	assert.deepEqual(indexed.files.map((f) => f.path), ["src/added #1", "src/cancel", "src/change", "src/remove"]);
	const byPath = new Map(all.files.map((file) => [file.path, file]));
	assert.equal(byPath.get("src/added #1").stage, "staged");
	assert.equal(byPath.get("src/remove").stage, "staged");
	assert.equal(byPath.get("src/change").stage, "partial");
	assert.deepEqual(byPath.get("src/change").index.version, indexed.files[2].version);
	assert.equal(byPath.get("src/cancel").stage, "indexOnly");
	assert.deepEqual(byPath.get("src/cancel").version, indexed.files[1].version);
	assert.equal(byPath.get("src/deleted").stage, undefined);
	assert.equal(byPath.get("src/untracked").stage, undefined);
	const frozen = (await staged({ path: "src/change" })).preview;
	assert.equal(frozen.current.text, "staged");
	assert.deepEqual(indexed.files[2].version, snapshotVersion(frozen.current));
	const result = await latest({ base, comparison: "tracked" });
	assert.deepEqual(
		result.files.map((f) => [f.path, f.status]),
		[
			["src/added #1", "added"],
			["src/change", "modified"],
			["src/deleted", "deleted"],
			["src/remove", "deleted"],
		],
	);
	assert.equal((await latest({ base, path: "src/remove" })).preview.current.kind, "deleted");
	assert.equal((await latest({ base, path: "src/change" })).preview.current.text, "working");
	assert.equal((await latest({ base, comparison: "tracked", path: "src/untracked" })).preview, undefined);
	await assert.rejects(latest({ base, path: "outside" }));
	await assert.rejects(latest({ base: "HEAD" }));
	assert.deepEqual(await index(), before);
	git("add", "-u");
	git("commit", "-qm", "changes");
	await assert.rejects(latest({ base, comparison: "tracked" }));
	const commit = git("rev-parse", "HEAD");
	assert.deepEqual((await latest({ comparison: commit })).files, result.files);
	assert.deepEqual((await latest({ comparison: "tracked" })).files, []);
});

// Test-only PATH shim: the real command completes, then the editor acts before
// the stdout pipe closes. No sleep or changes to the production program.
test("Latest: a staged deletion or a revert between diff and read invalidates the preview", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo");
	await mkdir(root);
	const git = fixtureGit(root);
	git("init", "-q");
	const path = "tracked",
		file = join(root, path);
	await writeFile(file, "A");
	git("add", path);
	git("commit", "-qm", "start");
	const base = git("rev-parse", "HEAD");
	const shim = join(host.home, "git");
	const on = {
		...host,
		env: {
			exec: (argv, options, c) =>
				host.env.exec(argv, { ...options, env: { ...options.env, PATH: host.home + ":" + process.env.PATH } }, c),
		},
	};
	for (const [action, expected] of [
		["git rm -q --cached tracked; printf untracked >tracked", "untracked"],
		["printf A >tracked", "A"],
	]) {
		await writeFile(file, "changed");
		git("add", path);
		await writeFile(
			shim,
			`#!/bin/sh
set -eu
PATH="\${PATH#*:}"
export PATH
git "$@"
case " $* " in
  *" diff "*) if [ ! -f fired ]; then touch fired; ${action}; fi;;
esac
`,
			{ mode: 0o700 },
		);
		const result = await machineCall(on, root, "", { kind: "latest", folder: root, base, path }, ctx);
		assert.equal(await readFile(file, "utf8"), expected);
		assert.equal(result.preview, undefined);
		await unlink(join(root, "fired"));
	}
});

test("permanent cleanup requires matching ownership and refuses unexpected directory entries", async (t) => {
	const { randomUUID } = await import("node:crypto");
	const host = (await remote(t, "local")).testHost();
	const parent = join(host.home, ".studio-review"),
		storage = "a".repeat(64),
		dir = join(parent, storage);
	await mkdir(parent, { mode: 0o700 });
	await mkdir(dir, { mode: 0o700 });
	const homeId = randomUUID(),
		volume = randomUUID();
	await writeFile(join(parent, "volume"), homeId);
	await writeFile(join(parent, "ticket"), randomUUID());
	await writeFile(join(parent, `owner-${storage}`), volume);
	await writeFile(join(dir, "volume"), volume);
	const clean = (id) => machineCall(host, host.home, storage, { kind: "destroy", homeId, volume: id }, ctx);
	await assert.rejects(clean(randomUUID()));
	const foreign = join(dir, "unexpected");
	await writeFile(foreign, "keep");
	await assert.rejects(clean(volume));
	assert.equal(await readFile(foreign, "utf8"), "keep");
	await unlink(foreign);
	assert.equal(await clean(volume), true);
	await assert.rejects(stat(dir), { code: "ENOENT" });
	assert.equal(await clean(volume), true);
});

test("Latest honors Git exclusions, nested boundaries, staged deletions and literal paths", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo");
	const folder = join(root, "src");
	await mkdir(folder, { recursive: true });
	const git = fixtureGit(root);
	const put = (name, text = "sample") => writeFile(join(folder, name), text);
	const scan = (args = {}) => machineCall(host, root, "", { kind: "latest", folder, observe: true, ...args }, ctx);
	git("init", "-q");
	await put(".gitignore", "*.local\n!keep.local\n");
	git("add", ".");
	git("commit", "-qm", "base");
	const base = git("rev-parse", "HEAD");
	await put("removed");
	git("add", ".");
	git("commit", "-qm", "later");
	git("rm", "--cached", "-q", "src/removed");
	await put("removed", "replacement");
	await writeFile(join(root, ".git/info/exclude"), "info.txt\n");
	await writeFile(join(host.home, ".gitconfig"), "[core]\n\texcludesFile = ~/ignore\n");
	await writeFile(join(host.home, "ignore"), "global.txt\n");
	for (const file of ["ignored.local", "keep.local", "info.txt", "global.txt", ":(all)*", "../outside"]) await put(file);
	await put("empty", "");
	await put("binary", "\0");
	await symlink("../outside", join(folder, "link"));
	await mkdir(join(folder, "nested"));
	fixtureGit(join(folder, "nested"))("init", "-q");
	await put("nested/private");
	await assert.rejects(scan({ base }));
	const { files } = await scan({});
	assert.deepEqual(files.map((f) => f.path).sort(), [
		"src/:(all)*",
		"src/binary",
		"src/empty",
		"src/keep.local",
		"src/link",
		"src/removed",
	]);
	assert.ok(files.every((f) => f.status === (f.path === "src/removed" ? "deleted" : "untracked")));
	assert.equal((await scan({ path: "src/removed" })).preview.current.kind, "deleted");
	for (const file of ["src/link", "src/binary"]) assert.equal(files.find((f) => f.path === file).version, undefined);
	for (const path of ["src/ignored.local", "src/global.txt", "src/info.txt"])
		assert.equal((await scan({ path })).preview, undefined);
	for (const path of ["src/empty", "src/:(all)*"]) {
		const { preview } = await scan({ path });
		assert.equal(preview.before.kind, "deleted");
		assert.deepEqual(snapshotVersion(preview.current), files.find((f) => f.path === path).version);
	}
});

test("Commit snapshots use the first parent and reject unrelated history", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "merge");
	await mkdir(root);
	const git = fixtureGit(root);
	const add = async (path) => {
		await writeFile(join(root, path), path);
		git("add", path);
		git("commit", "-qm", path);
	};
	git("init", "-q", "-b", "trunk");
	await add("base");
	git("switch", "-qc", "side");
	await add("from-side");
	const side = git("rev-parse", "HEAD");
	git("switch", "-q", "trunk");
	await add("from-trunk");
	const scan = (comparison, path) =>
		machineCall(host, root, "", { kind: "latest", comparison, folder: root, path }, ctx);
	await assert.rejects(scan(side));
	await assert.rejects(scan("HEAD~1"));
	git("merge", "--no-ff", "-qm", "merge", "side");
	const merge = git("rev-parse", "HEAD");
	await writeFile(join(root, "from-side"), "not the merge");
	git("add", "from-side");
	const index = await readFile(join(root, ".git/index"));
	assert.deepEqual((await scan(merge)).files, [{ path: "from-side", status: "added" }]);
	const { preview } = await scan(merge, "from-side");
	assert.equal(preview.before.kind, "deleted");
	assert.equal(preview.current.text, "from-side");
	assert.deepEqual(await readFile(join(root, ".git/index")), index);
});

test("Review windows preserve UTF-8, long lines, unequal sides and final newlines", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo");
	await mkdir(root);
	const git = fixtureGit(root);
	git("init", "-q");
	const path = "large.txt", file = join(root, path);
	const before = "old\nsecond\n";
	await writeFile(file, before);
	git("add", path);
	git("commit", "-qm", "base");
	const text = "a".repeat(REVIEW_PAGE_BYTES - 8) + "🌱" + "文".repeat(300000) + "\nsecond\nlast";
	await writeFile(file, text);
	git("add", path);
	const open = (args) => machineCall(host, root, "", { kind: "latest", folder: root, path, ...args }, ctx);
	for (const comparison of ["latest", "staged"]) {
		let old = "", current = "", cursor;
		for (let n = 0; n < 8; n++) {
			const { preview, version } = await open({ comparison, ...cursor });
			assert.deepEqual(version, snapshotVersion({ kind: "file", executable: false, text }));
			assert.ok(preview.current.text.isWellFormed());
			assert.ok(pageLines(preview).reduce((bytes, row) => bytes + 1 + Buffer.byteLength(row.text), 0) <= REVIEW_PAGE_BYTES);
			old += preview.before.text;
			current += preview.current.text;
			cursor = preview.next;
			if (!cursor) break;
		}
		assert.equal(cursor, undefined);
		assert.equal(old, before);
		assert.ok(current === text);
	}
});

test("Review aligns the whole diff before paging and keeps both source coordinates", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo");
	await mkdir(root);
	const git = fixtureGit(root);
	git("init", "-q");
	const path = "rows.txt", file = join(root, path);
	const original = Array.from({ length: REVIEW_PAGE_LINES + 1 }, (_, i) => `source ${i + 1}\n`);
	await writeFile(file, original.join(""));
	git("add", path);
	git("commit", "-qm", "base");
	const open = async (comparison, cursor) => (await machineCall(host, root, "", {
		kind: "latest", folder: root, path, comparison, ...cursor,
	}, ctx)).preview;
	async function check(comparison, edited, changes) {
		let cursor, old = 1, now = 1;
		const actual = [];
		do {
			const page = await open(comparison, cursor);
			assert.equal(page.oldStart, old);
			assert.equal(page.newStart, now);
			for (const row of pageLines(page)) {
				if (row.change !== "add") assert.equal(row.text, original[old++ - 1]);
				if (row.change !== "remove") assert.equal(row.text, edited[now++ - 1]);
				if (row.change !== "same") actual.push(row);
			}
			cursor = page.next;
		} while (cursor);
		assert.equal(old, original.length + 1);
		assert.equal(now, edited.length + 1);
		assert.deepEqual(actual, changes);
	}
	const inserted = ["inserted\n", ...original];
	await writeFile(file, inserted.join(""));
	git("add", path);
	const addition = [{ change: "add", text: inserted[0] }];
	await check("latest", inserted, addition);
	await writeFile(file, original.slice(1).join(""));
	await check("latest", original.slice(1), [{ change: "remove", text: original[0] }]);
	await check("staged", inserted, addition);
	git("commit", "-qm", "insert first line");
	await check(git("rev-parse", "HEAD"), inserted, addition);
});

test("Review counts unified UTF-8 bytes and keeps replacement pairs on the same page", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo");
	await mkdir(root);
	const git = fixtureGit(root);
	git("init", "-q");
	const path = "page.txt", file = join(root, path);
	const open = async (cursor) => (await machineCall(host, root, "", {
		kind: "latest", folder: root, path, ...cursor,
	}, ctx)).preview;
	// ' a\n' + '-文\n' + '+🌱\n' cost 3 + 5 + 6 bytes; pad the shared line to exactly 500 KB.
	const prefix = "a".repeat(REVIEW_PAGE_BYTES - 13) + "\n";
	await writeFile(file, prefix + "文\ntail\n");
	git("add", path);
	git("commit", "-qm", "base");
	await writeFile(file, prefix + "🌱\ntail\n");
	const first = await open();
	assert.equal(first.ops, "=!");
	assert.deepEqual(first.next, { line: 3, column: 0 });
	assert.equal((await open(first.next)).current.text, "tail\n");
	await writeFile(file, prefix + "🌱x\ntail\n");
	const shorter = await open();
	assert.equal(shorter.ops, "=");
	assert.equal((await open(shorter.next)).ops, "!=");

	const common = "a\n".repeat(REVIEW_PAGE_LINES - 1);
	await writeFile(file, common + "old\n");
	git("commit", "-qam", "many rows");
	await writeFile(file, common + "new\n");
	const rows = await open();
	assert.equal(rows.ops.length, REVIEW_PAGE_LINES - 1);
	assert.deepEqual(rows.next, { line: REVIEW_PAGE_LINES, column: 0 });
	assert.equal((await open(rows.next)).ops, "!");
	const folded = await open({ context: [] });
	assert.equal(folded.ops, "===!");
	assert.equal(folded.next, undefined);
});

test("Unmerged paths stay readable without hiding ordinary changes, even after markers disappear", async (t) => {
	const host = (await remote(t, "local")).testHost();
	const root = join(host.home, "repo"), folder = join(root, "src");
	await mkdir(folder, { recursive: true });
	const git = fixtureGit(root);
	const put = (name, value) => writeFile(join(root, name), value + "\n");
	const latest = (args) => machineCall(host, root, "", { kind: "latest", folder, ...args }, ctx);
	const path = "src/a";
	git("init", "-qb", "one");
	for (const name of [path, "outside", "src/delete", "src/normal"]) await put(name, "base");
	git("add", ".");
	git("commit", "-qm", "base");
	git("checkout", "-qb", "two");
	for (const name of [path, "outside", "src/delete", "src/add"]) await put(name, "other");
	git("add", ".");
	git("commit", "-qm", "other");
	git("checkout", "-q", "one");
	for (const name of [path, "outside", "src/add"]) await put(name, "current");
	git("rm", "-q", "src/delete");
	git("add", ".");
	git("commit", "-qm", "current");
	assert.throws(() => git("merge", "two"));
	assert.ok(git("ls-files", "-u", "--", path));
	await put("src/normal", "staged");
	git("add", "src/normal");
	await put("src/normal", "<<<<<<< HEAD");
	const before = await readFile(join(root, ".git/index"));
	const list = await latest({ observe: true });
	assert.equal(list.conflicts, 3);
	assert.equal(list.files.length, 4);
	assert.equal(list.files.find(f => f.path === "src/normal").stage, "partial");
	assert.equal(list.files.filter(f => f.stage === "conflict").length, 3);
	const staged = await latest({ observe: true, comparison: "staged" });
	assert.equal(staged.conflicts, 3);
	assert.deepEqual(staged.files.map(f => f.path), ["src/normal"]);
	const markers = await readFile(join(root, path), "utf8");
	assert.equal((await latest({ path })).preview.current.text, markers);
	assert.equal((await latest({ path, digestOnly: true })).version, undefined);
	assert.deepEqual(await readFile(join(root, ".git/index")), before);
	assert.equal(await readFile(join(root, path), "utf8"), markers);
	await put(path, "current");
	const same = (await latest({ observe: true })).files.find(f => f.path === path);
	assert.equal(same.stage, "conflict");
	assert.equal(same.status, "noDiff");
	assert.equal(same.version, undefined);
	git("add", path);
	const resolved = await latest({ observe: true });
	assert.equal(resolved.conflicts, 2);
	assert.ok(!resolved.files.some(f => f.path === path));
});
