import { test } from "node:test";
import assert from "node:assert/strict";
import { inputFor, history, selectedDrafts, clip, MAX_INPUT } from "../budget.ts";
import { placeThreads } from "../anchors.ts";
import { parsePatch } from "../patch.ts";
function row(comment, body = "hello", parent = "", state = "draft") {
	return {
		comment,
		parent,
		body,
		state,
		anchor: {
			machine: "local",
			root: "/work",
			path: "example.ts",
			side: "new",
			line: 2,
			endLine: 3,
			quote: ["a()", "}"],
		},
	};
}
const payload = (s) => JSON.parse(s.slice(s.indexOf("\n")));
test("selection is exact, across roots; no unrelated history or drafts", () => {
	const a = row("a", "change me"),
		b = row("b", "not selected"),
		c = row("c", "plan"),
		d = row("d", "old", "", "open");
	c.anchor.root = "/other";
	const rows = [a, b, c, d];
	const chosen = selectedDrafts(rows, ["a", "c"]);
	const text = inputFor(chosen, "note");
	assert.ok(!text.includes("not selected"));
	assert.equal(payload(text).note, "note");
	assert.deepEqual(
		payload(text).items.map((r) => [r.text, r.root]),
		[
			["change me", "/work"],
			["plan", "/other"],
		],
	);
	for (const ids of [[], ["b", "b"], ["d"], ["a", "unknown"]]) assert.equal(selectedDrafts(rows, ids), undefined);
});
test("follow-up only passes the new question and parent reference", () => {
	const [reply] = payload(inputFor([row("b", "[Review] check this", "a")], "")).items;
	assert.equal(reply.text, "[Review] check this");
	assert.ok(!("action" in reply));
	assert.equal(reply.thread, "a");
	assert.equal(reply.id, "b");
	assert.equal(reply.quote, undefined);
});
test("budget includes escaped JSON, bounds both count and quotes and never truncates instructions", () => {
	const rows = Array.from({ length: 16 }, (_, i) => row(`${i}`));
	for (const r of rows) r.anchor.quote = ["<".repeat(4000)];
	const text = inputFor(rows, "");
	assert.ok(text.length <= MAX_INPUT);
	assert.ok(!text.includes("<"));
	assert.equal(payload(text).items.length, 16);
	assert.equal(payload(text).items[0].quote.length, 480);
	assert.equal(inputFor([...rows, row("overflow")], ""), undefined);
	assert.equal(inputFor([row("a", "x".repeat(7900)), row("b", "y".repeat(7900))], ""), undefined);
	assert.equal(clip("😀abc", 2), "…");
});
test("pages never expose drafts; history only returns one thread", () => {
	const rows = Array.from({ length: 100 }, (_, i) => row(`id${i}`, "open", "", "open"));
	rows.push(row("z", "done", "", "resolved"), row("x", "mine"));
	for (let i = 0; i < 6; i++) rows.push(row(`r${i}`, "reply", "id3", "open"));
	assert.equal(history(rows, undefined, false, 0).page.length, 8);
	assert.equal(history(rows, undefined, true, 0).page[0].comment, "z");
	const page = history(rows, "id3", true, 0);
	assert.equal(page.more, true);
	assert.equal(page.page.length, 4);
	assert.deepEqual(
		history(rows, "id3", true, 4).page.map((r) => r.comment),
		["r1", "r0", "id3"],
	);
	assert.equal(history(rows, "x", true, 0).page.length, 0);
});
test("moved selection requires an unambiguous full quote, not just a matching brace", () => {
	const t = { start: row("a"), replies: [] };
	function place(lines) {
		return placeThreads(
			lines.map((text, i) => ({ kind: "line", new: i + 1, text })),
			[t],
		);
	}
	assert.equal(place(["a()", "}"]).at.get(1)[0], t);
	assert.equal(place(["", "b()", "}"]).outdated[0], t);
	assert.equal(place(["a()", "}", "a()", "}"]).outdated[0], t);
});
test("patch tracks both sides and their line numbers", () => {
	const parsed = parsePatch("@@ -12,2 +12,2 @@\n a\n-old\n+new\n");
	assert.deepEqual(parsed.old, ["a", "old"]);
	assert.deepEqual(parsed.new, ["a", "new"]);
	assert.equal(parsed.rows.at(-1).new, 13);
});

import { range } from "../drag.ts";
test("upward and downward drags include both ends", () => {
	assert.deepEqual(range("new", 4, 9), range("new", 9, 4));
	assert.deepEqual(range("new", 9, 4), { side: "new", from: 4, to: 9 });
	assert.deepEqual(range("old", 1, 1), { side: "old", from: 1, to: 1 });
});
test("shift preview extends only an existing selection on the starting side", () => {
	const prev = range("old", 10, 14);
	assert.deepEqual(range("old", 8, 6, prev), { side: "old", from: 6, to: 14 });
	assert.deepEqual(range("new", 8, 6, prev), { side: "new", from: 6, to: 8 });
});

test("region replies reference the opening crop; no image bytes in the prompt", () => {
	const reply = row("b", "Why?", "a");
	const region = { page: 3, left: 0, top: 100, right: 200, bottom: 300, hash: "a".repeat(64) };
	reply.anchor.region = region;
	reply.anchor.path = "diagram.pdf";
	const text = inputFor([reply], "");
	assert.match(text, /local__code_threads__tools__region/);
	const {
		items: [item],
	} = JSON.parse(text.slice(text.lastIndexOf("\n")));
	assert.equal(item.thread, "a");
	assert.deepEqual(item.region, region);
	assert.equal(item.lines, undefined);
	assert.equal(item.quote, undefined);
});
