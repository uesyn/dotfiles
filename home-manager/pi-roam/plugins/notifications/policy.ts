import type { ConversationRecord, EntryId, EntryRecord, RunEnd } from "@earendil-works/pi-roam/v1/worker";
export type Preferences = { complete: boolean; failed: boolean; all: boolean; projects: string[] };
export const defaults: Preferences = { complete: true, failed: true, all: true, projects: [] };
export function preferences(value: Preferences): Preferences {
	const { complete, failed, all, projects } = value;
	if (
		[complete, failed, all].some((v) => typeof v !== "boolean") ||
		!Array.isArray(projects) ||
		projects.length > 256 ||
		projects.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id))
	)
		throw Error("preferences");
	return { complete, failed, all, projects: [...new Set(projects)] };
}
export function selected(prefs: Preferences, kind: "complete" | "failed", project?: string) {
	return !!project && prefs[kind] && (prefs.all || prefs.projects.includes(project));
}

// Only committed run ends reach this policy. A failed run need not have appended
// an entry, so identify it by its own task, never by a previous answer's id.
export async function transition(
	end: RunEnd,
	conversation: ConversationRecord | undefined,
	read: (id: EntryId) => Promise<EntryRecord | undefined>,
) {
	if (!conversation || conversation.owner !== undefined) return;
	if (end.kind === "unanswered") {
		if (end.reason === "aborted" || end.reason === "reset") return;
		return { id: String(end.taskId), kind: "failed" as const };
	}
	if (end.cut || end.reason !== "answer") return;
	const entry = await read(end.answer);
	// Keep the sessions reporter's final-answer rule, including thinking-only answers.
	const message = entry?.model?.[0];
	const final =
		entry?.kind === "pi.assistant" &&
		message?.role === "assistant" &&
		!message.content.some((c) => c.type === "toolCall") &&
		message.content.some(
			(c) => (c.type === "text" && c.text.trim()) || (c.type === "thinking" && c.thinking.trim()),
		);
	if (final) return { id: String(end.answer), kind: "complete" as const };
}

// The VAPID contact is disclosed to push providers, not fetched. Only
// accept an explicit public-looking address, never infer it from Host.
export function validSubject(value: unknown): value is string {
	if (typeof value !== "string" || value.length > 512 || /[\s\\?#]/.test(value)) return false;
	if (value === "") return true;
	const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
	const publicName = (name: string) =>
		domain.test(name) && !/(?:^|\.)(localhost|local|internal|lan|home|invalid)$/i.test(name);
	if (value.startsWith("mailto:")) {
		const parts = value.slice(7).split("@");
		return parts.length === 2 && /^[A-Za-z0-9_+.-]+$/.test(parts[0]!) && publicName(parts[1]!);
	}
	try {
		const url = new URL(value);
		return /^https:\/\/[^/@]+(?:\/|$)/.test(value) && !url.username && !url.password && publicName(url.hostname);
	} catch {
		return false;
	}
}
