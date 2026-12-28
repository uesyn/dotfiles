import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceLines, parsePatch } from "../../../review-sdk/patch.ts";
import { bounds, rectangle } from "../../../review-sdk/media.ts";
import { placeThreads } from "../../threads/anchors.ts";
import { compose, coordinator, projector } from "../../../review-sdk/annotations.ts";

const file = { kind: "file", machine: "test", path: "/work/a" };
const scope = { session: "session", resource: file };
const source = { ...scope, kind: "source", patch: sourceLines("one\r\ntwo\r\n") };
const diff = {
	...scope,
	kind: "diff",
	resource: { kind: "diff", machine: file.machine, root: "/work", path: "a", range: { from: "head", to: "working" } },
	patch: parsePatch("@@ -1,2 +1,2 @@\n-old\n+new\n same\n@@ -9 +9 @@\n tail\n"),
};
const media = { ...scope, kind: "media", page: 2, hash: "a".repeat(64) };
const lines = { kind: "source", from: 1, to: 2 };
const box = rectangle({ x: 0.75, y: 1.2 }, { x: -0.5, y: 0.2 });
const region = { kind: "media", page: 2, hash: media.hash, box };

test("Source: one-based inclusive rows include the final empty line", () => {
	const locate = projector(source);
	assert.deepEqual(locate(lines), { kind: "inline", row: 1 });
	assert.equal(locate({ ...lines, to: 3 }).row, 2);
	for (const to of [0, 1.2, 4, Number.MAX_SAFE_INTEGER]) assert.equal(locate({ ...lines, to }).kind, "unavailable");
	assert.equal(locate({ ...lines, kind: "diff", side: "old" }).kind, "unavailable");
});

test("Diff: side-specific patch rows, never split display indices or unexpanded gaps", () => {
	const locate = projector(diff);
	const old = { kind: "diff", side: "old", from: 1, to: 1 };
	assert.equal(locate(old).row, 1);
	assert.equal(locate({ ...old, side: "new" }).row, 2);
	assert.equal(locate({ ...old, to: 2 }).row, 3);
	assert.equal(locate({ ...old, to: 9 }).kind, "unavailable");
	assert.equal(locate({ ...old, from: 9, to: 9 }).row, 5);
	assert.equal(locate(lines).kind, "unavailable");
});

test("Threads adapter: follow a unique quote, never silently choose among duplicates", () => {
	const thread = { start: { anchor: { side: "new", endLine: 1, quote: ["two"] } } };
	const result = placeThreads(source.patch.rows, [thread]);
	assert.deepEqual(result.at.get(projector(source)(lines).row), [thread]);
	const rows = sourceLines("one\ntwo\ntwo").rows;
	assert.deepEqual(placeThreads(rows, [thread]).outdated, [thread]);
	const changed = { ...source, patch: sourceLines("one\ntwo\ntwo") };
	const resultBatch = { surface: changed, marks: [{ id: "a", target: { ...lines, to: 1 }, quote: ["two"] }] };
	assert.deepEqual(
		[...compose(changed, [threads], new Map([[threads, resultBatch]])).placed.values()],
		[{ kind: "stale" }],
	);
});

test("Media: zoom-independent, distinguish page change, changed file and invalid geometry", () => {
	const locate = projector(media);
	assert.deepEqual(bounds(locate(region).box), { left: "0%", top: "20%", width: "75%", height: "80%" });
	assert.equal(locate({ ...region, page: 3 }).kind, "other-page");
	assert.equal(locate({ ...region, page: 3, hash: "b".repeat(64) }).kind, "stale");
	for (const bad of [
		{ page: 0 },
		{ box: { ...box, right: 0 } },
		{ box: { ...box, left: -1 } },
		{ box: { ...box, bottom: 10001 } },
	])
		assert.equal(locate({ ...region, ...bad }).kind, "unavailable");
});

const threads = { id: "threads", writable: true };
const notes = { id: "notes", writable: true };
const lint = { id: "lint", writable: false };
const providers = [threads, notes, lint];
const mark = { id: "1", target: region };
const batch = { surface: media, marks: [mark] };

test("Same local ID and same position coexist in registry order, not arrival order", () => {
	const batches = new Map([
		[notes, batch],
		[threads, batch],
	]);
	const { placed } = compose(media, providers, batches);
	assert.deepEqual([...placed.keys()], ['["threads","1"]', '["notes","1"]']);
	assert.equal(compose(media, [], batches).placed.size, 0);
});

test("Bad batches are atomic and do not remove another provider's output", () => {
	const { placed, rejected } = compose(
		media,
		providers,
		new Map([
			[notes, { ...batch, marks: [mark, mark] }],
			[threads, batch],
		]),
	);
	assert.deepEqual([...placed.keys()], ['["threads","1"]']);
	assert.deepEqual(rejected, ["notes"]);
});

test("Reject late marks even when path, page and hash or provider name are unchanged", () => {
	const batches = new Map([[notes, batch]]);
	for (const next of [
		{ ...media },
		{ ...media, session: "other" },
		{ ...media, resource: { ...file, machine: "other" } },
	])
		assert.equal(compose(next, providers, batches).placed.size, 0);
	assert.equal(compose(media, [{ ...notes }], batches).placed.size, 0);
});

test("Read-only and retired providers cannot claim a selection", () => {
	const a = coordinator(media, providers, () => () => {});
	assert.equal(a.start(lint, media), undefined);
	assert.equal(a.start({ ...notes }, media), undefined);
	a.remove(notes);
	assert.equal(a.start(notes, media), undefined);
});

test("One writer per tab; late cleanup cannot release the next editor", () => {
	let pins = 0;
	const pin = () => {
		pins++;
		return () => pins--;
	};
	const a = coordinator(source, providers, pin),
		b = coordinator(source, providers, pin);
	const first = a.start(threads, source),
		other = b.start(notes, source);
	assert.equal(a.start(notes, source), undefined);
	assert.equal(a.navigate(diff), false);
	first.finish();
	const second = a.start(threads, source);
	first.finish();
	assert.equal(second.current(), true);
	a.remove(notes);
	assert.equal(pins, 2);
	a.remove(threads);
	assert.equal(pins, 1);
	assert.ok(other.current());
	other.finish();
	assert.equal(pins, 0);
});

test("Late extraction after reload or permission loss cannot commit, even at the same path", async () => {
	const a = coordinator(media, providers, () => () => {});
	const lease = a.start(threads, media);
	const late = Promise.resolve("old crop").then((data) => (lease.current() ? data : undefined));
	const next = { ...media };
	a.invalidate(next);
	assert.ok(lease.signal.aborted);
	assert.equal(await late, undefined);
	assert.equal(a.start(threads, media), undefined);
	assert.ok(a.navigate(diff));
});
