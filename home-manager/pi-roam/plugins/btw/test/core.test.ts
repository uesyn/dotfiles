import { test } from "node:test";
import assert from "node:assert/strict";
import { command, inside, readArgs, snapshot } from "../core.ts";
import {
	fauxAssistantMessage,
	fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
test("only the exact slash command and plain text are taken", () => {
	assert.equal(command(["/btw"]), "");
	assert.equal(command(["/btw 質問"]), "質問");
	assert.equal(command(["/btwn"]), undefined);
	assert.equal(command(["hi /btw"]), undefined);
});
test("reject adjacent directory, traversal and non read calls", () => {
	assert.equal(inside("/proj", "/project/file"), false);
	assert.equal(inside("/proj", "/proj/../file"), false);
	assert.equal(inside("/proj", "/proj/a"), true);
	for (const name of [
		"write",
		"edit",
		"bash",
		"codemode",
		"ls",
		"find",
		"grep",
	])
		assert.equal(readArgs(fauxToolCall(name, { path: "a" })), undefined);
	assert.equal(
		readArgs(fauxToolCall("read", { path: "a", offset: -1 })),
		undefined,
	);
});
test("drop incomplete tool rounds without touching main", () => {
	const a = fauxAssistantMessage("hello");
	const b = fauxAssistantMessage([fauxToolCall("read", { path: "a" })], {
		stopReason: "toolUse",
	});
	const main = [a, b];
	assert.deepEqual(snapshot(main), [a]);
	assert.equal(main.length, 2);
});
