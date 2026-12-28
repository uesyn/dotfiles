import { test } from "node:test";
import assert from "node:assert/strict";
import { inside, readArgs, snapshot } from "../core.ts";
import {
	fauxAssistantMessage,
	fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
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
import { conversationText, pack, QuestionError } from "../context.ts";
test("only visible text persists; checkpoints keep signatures but not diagnostics", () => {
	const answer = fauxAssistantMessage([
		{ type: "text", text: "visible" },
		{ type: "thinking", thinking: "secret", thinkingSignature: "signed" },
		{ type: "thinking", thinking: "unsigned" },
	]);
	answer.responseId = "tracking";
	const messages = [
		answer,
		{
			role: "toolResult" as const,
			timestamp: 1,
			toolCallId: "x",
			toolName: "read",
			content: [{ type: "text" as const, text: "file bytes" }],
			isError: false,
			details: { secret: "diagnostic" },
		},
	];
	assert.deepEqual(JSON.parse(conversationText(messages)), [
		{ role: "assistant", text: "visible" },
	]);
	const saved = pack(messages);
	assert.match(saved, /file bytes/);
	assert.match(saved, /signed/);
	assert.doesNotMatch(saved, /tracking|diagnostic|unsigned/);
	assert.throws(
		() => pack([fauxAssistantMessage("x".repeat(4 * 1024 * 1024))]),
		QuestionError,
	);
});

import { messages, taskMessage } from "../messages.ts";
test("saved failures render from keys and pre-localization history", () => {
	assert.deepEqual(taskMessage("stopped"), messages.message("stopped"));
	assert.deepEqual(taskMessage("回答を停止しました。"), messages.message("stopped"));
	assert.deepEqual(taskMessage("unknown"), messages.message("failed"));
});
