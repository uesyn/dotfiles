import { invalidQuestion, type TaskError } from "./messages.ts";
import type {
	Message,
	AssistantMessage,
	TextContent,
} from "@earendil-works/pi-roam/v1/worker";
import type { Thread } from "./contract.ts";
import { readArgs, snapshot } from "./core.ts";

// Only explicitly chosen, user-facing messages may cross the task error boundary.
export class QuestionError extends Error {
	readonly key: TaskError;
	constructor(key: TaskError) {
		super(key);
		this.key = key;
	}
}
const LIMIT = 4 * 1024 * 1024;
type Line = { role: "user" | "assistant"; text: string };

// Long-lived history is text only. No tool arguments/results, system prompt,
// attachments, reasoning, provider IDs, diagnostic payloads or tool definitions.
export function conversationText(messages: readonly Message[]) {
	const lines: Line[] = [];
	for (const message of snapshot(messages)) {
		if (message.role !== "user" && message.role !== "assistant") continue;
		const text =
			typeof message.content === "string"
				? message.content
				: message.content
						.filter((p) => p.type === "text")
						.map((p) => p.text)
						.join("\n");
		if (text.trim()) lines.push({ role: message.role, text });
	}
	const packed = JSON.stringify(lines);
	if (Buffer.byteLength(packed) > LIMIT)
		throw invalidQuestion("conversationLimit");
	return packed;
}
const usage: AssistantMessage["usage"] = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
export function contextMessages(
	prefix: string,
	history: Thread["history"],
	model: { api: AssistantMessage["api"]; provider: string; id: string },
): Message[] {
	const lines: Line[] = JSON.parse(prefix);
	for (const { question, answer } of history)
		lines.push(
			{ role: "user", text: question },
			{ role: "assistant", text: answer },
		);
	return lines.map(({ role, text }): Message =>
		role === "user"
			? { role, content: text, timestamp: 0 }
			: {
					role,
					content: [{ type: "text", text }],
					api: model.api,
					model: model.id,
					provider: model.provider,
					stopReason: "stop",
					timestamp: 0,
					usage,
				},
	);
}

// Only the unfinished round needs the provider's signed blocks and tool outputs.
// WorkDoc is retired on completion, failure, stop, recovery cleanup or deletion.
function textPart({ text, textSignature }: TextContent): TextContent {
	return { type: "text", text, textSignature };
}
function checkpoint(m: Message): Message {
	const { timestamp } = m;
	if (m.role === "user" && typeof m.content === "string")
		return { role: "user", content: m.content, timestamp };
	if (m.role === "toolResult")
		return {
			role: "toolResult",
			timestamp,
			toolCallId: m.toolCallId,
			toolName: m.toolName,
			isError: m.isError,
			content: m.content.map((p) =>
				p.type === "text"
					? textPart(p)
					: { type: "image", data: p.data, mimeType: p.mimeType },
			),
		};
	if (m.role !== "assistant") throw new Error("unexpected checkpoint role");
	const content: AssistantMessage["content"] = [];
	for (const p of m.content) {
		if (p.type === "text") content.push(textPart(p));
		if (p.type === "thinking" && p.thinkingSignature)
			content.push({
				type: "thinking",
				thinking: p.thinking,
				thinkingSignature: p.thinkingSignature,
				redacted: p.redacted,
			});
		if (p.type === "toolCall")
			content.push({
				type: "toolCall",
				id: p.id,
				name: p.name,
				arguments: readArgs(p) ?? {},
				namespace: p.namespace,
				thoughtSignature: p.thoughtSignature,
			});
	}
	return {
		role: "assistant",
		timestamp,
		api: m.api,
		provider: m.provider,
		model: m.model,
		stopReason: m.stopReason,
		content,
		usage,
	};
}
export function pack(messages: Message[]) {
	const data = JSON.stringify(messages.map(checkpoint));
	if (Buffer.byteLength(data) > LIMIT)
		throw new QuestionError("readLimit");
	return data;
}
