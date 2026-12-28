import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveChange, route } from "../route.ts";
import { currentPick, rangeOf } from "../../../review-sdk/range.ts";
import { sourceLines } from "../../../review-sdk/patch.ts";

const machine = "test-machine";
const range = { from: "base", to: "working" };
const diff = { kind: "diff", machine, root: "/work", path: "nested/変更 #1.ts", range };

test("session tab routes distinguish machines, paths and comparisons", () => {
	for (const resource of [
		diff,
		{ kind: "file", machine, path: "/work/NOTES" },
		{ kind: "file", machine, path: "C:\\work\\a.txt" },
	]) {
		assert.deepEqual(route.parse(route.format(resource))?.value, resource);
	}
	assert.notDeepEqual(route.format(diff), route.format({ ...diff, range: { ...range, to: "head" } }));
});

test("nested comparisons use router-safe segments and preserve literal percent escapes", () => {
	for (const path of ["nested/変更 #1.ts", "nested/%2F.ts", "literal\\name"]) {
		const resource = { ...diff, path };
		const parts = route.format(resource);
		assert.ok(parts.every((part) => !/[/\\]/.test(part)));
		assert.deepEqual(route.parse(parts)?.value, resource);
	}
	assert.deepEqual(
		route.parse(["diff", machine, JSON.stringify([range.from, range.to, diff.path]), "work"])?.value,
		diff,
	);
});

test("malformed or escaping routes never produce a request", () => {
	for (const parts of [
		["file", "", "x"],
		["file", machine, "a/b"],
		["file", machine, "x".repeat(4096)],
		["file", machine, "bad\0name"],
		["diff", machine, "{"],
		["diff", machine, "null"],
		["other", machine, "x"],
		route.format({ ...diff, path: "../escape" }),
		route.format({ ...diff, path: "bad\0file" }),
		route.format({ ...diff, root: "C:\\work", path: "..\\escape" }),
		route.format({ ...diff, path: "a/../b" }),
		route.format({ ...diff, range: { from: "", to: "x" } }),
	])
		assert.equal(route.parse(parts), undefined);
});

test("revision ranges are inclusive and selection order independent", () => {
	const rows = ["working", "head", "base"].map((revision) => ({ revision }));
	for (const [anchor, other] of [
		["working", "base"],
		["base", "working"],
	])
		assert.deepEqual(rangeOf(rows, { kind: "revisions", anchor, other }), range);
	assert.equal(rangeOf([], { kind: "all" }), undefined);
	assert.deepEqual(
		sourceLines("one\r\ntwo\n").rows.map((row) => [row.new, row.text]),
		[
			[1, "one"],
			[2, "two"],
			[3, ""],
		],
	);
});

test("lazy comparison listings descend multiple levels and stop on a repeated folder", async () => {
	const path = "new/sub/nested.ts";
	const requests = [];
	const result = await resolveChange(path, async (folder) => {
		requests.push(folder);
		return { files: folder === "new/sub" ? [{ path }] : [], folders: [{ path: folder ? "new/sub" : "new" }] };
	});
	assert.deepEqual(requests, [undefined, "new", "new/sub"]);
	assert.equal(result.path, path);
	assert.equal(await resolveChange(path, async () => ({ files: [], folders: [{ path: "new" }] })), undefined);
});
test("a disappeared revision resets both the range and the Shift anchor", () => {
	const rows = [{ revision: "head" }, { revision: "base" }];
	for (const [anchor, other] of [
		["working", "head"],
		["base", "working"],
	])
		assert.deepEqual(currentPick(rows, { kind: "revisions", anchor, other }), { kind: "all" });
	const pick = { kind: "revisions", anchor: "head", other: "base" };
	assert.equal(currentPick(rows, pick), pick);
});
