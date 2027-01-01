import type {
	Agent,
	Message,
	ToolCall,
	ExecutionEnv,
	Models,
	ToolExecutionApi,
	ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { pathBelow, pathParts, type Context } from "@earendil-works/pi-roam/v1";

// A live main turn may end in an assistant call whose results are not committed yet.
export function snapshot(messages: readonly Message[]) {
	const pending = new Set<string>();
	let start = -1;
	for (const [i, m] of messages.entries()) {
		if (m.role === "assistant")
			for (const part of m.content)
				if (part.type === "toolCall") {
					if (!pending.size) start = i;
					pending.add(part.id);
				}
		if (m.role === "toolResult") pending.delete(m.toolCallId);
	}
	return messages.slice(0, pending.size ? start : messages.length);
}
export function inside(root: string, file: string) {
	// The read-only tool accepts canonical POSIX files strictly below the root.
	return pathParts(root)?.root === "/" && !/(?:^|\/)\.\.(?:\/|$)/.test(file) && !!pathBelow(root, file)?.length;
}
export function readArgs(call: ToolCall) {
	if (call.name !== "read") return;
	const { path, offset, limit } = call.arguments;
	if (typeof path !== "string" || !path || path.includes("\0")) return;
	for (const n of [offset, limit])
		if (
			n !== undefined &&
			(typeof n !== "number" || !Number.isSafeInteger(n) || n < 1)
		)
			return;
	return {
		path,
		...(typeof offset === "number" ? { offset } : {}),
		...(typeof limit === "number" ? { limit } : {}),
	};
}
export function enabledRead(agent: Agent) {
	if (!agent.tools.some((x) => x.name === "read")) return;
	return agent.extensions
		.find((e) => e.name === "pi.tools.coding")
		?.tools?.find((x) => x.name === "read");
}
export async function readOnly(
	call: ToolCall,
	agent: Agent,
	models: Models,
	env: ExecutionEnv | undefined,
	ctx: Context,
): Promise<ToolResultMessage> {
	const base = {
		role: "toolResult" as const,
		toolCallId: call.id,
		toolName: call.name,
		timestamp: Date.now(),
	};
	const denied: ToolResultMessage = {
		...base,
		isError: true,
		content: [
			{
				type: "text",
				text: "Unavailable. Only enabled project file reads are allowed. Answer from available context.",
			},
		],
	};
	const args = readArgs(call);
	if (!args || !env) return denied;
	const tool = enabledRead(agent);
	if (!tool) return denied;
	try {
		const root = await env.canonicalPath(env.cwd, ctx),
			absolute = await env.absolutePath(args.path, ctx);
		if (!root.ok || !absolute.ok) return denied;
		const file = await env.canonicalPath(absolute.value, ctx);
		if (!file.ok || !inside(root.value, file.value)) return denied;
		// Invoke only Pi's own guarded registration (checks current grant and read switch).
		// No executor, commit API or other tool dispatch is supplied.
		const api = {
			env,
			models,
			agent: async () => agent,
			callId: call.id,
		} as unknown as ToolExecutionApi;
		const result = await tool.execute({ ...args, path: file.value }, api, ctx);
		if (result.kind || result.isError || !result.output) return denied;
		return { ...base, isError: false, content: result.output };
	} catch {
		ctx.abortSignal?.throwIfAborted();
		return denied;
	}
}
