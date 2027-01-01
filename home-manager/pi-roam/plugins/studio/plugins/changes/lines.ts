import type { LatestView } from "../../review-sdk/latest.ts";

export type Line = { change: "same" | "add" | "remove"; text: string };
type Page = Pick<LatestView, "before" | "current" | "ops">;

// The machine aligned both sources before slicing them. Never compute a new
// edit script for an isolated page: repeated lines can shift at a boundary.
export function pageLines({ before, current, ops }: Page): Line[] {
	const split = (side: Page["current"]) => side.kind === "file" ? side.text.match(/[^\n]*\n|[^\n]+$/g) ?? [] : [];
	const left = split(before), right = split(current);
	const rows: Line[] = [];
	let i = 0, j = 0;
	// Emit replacements as a unified block (removals before additions).
	const pending: Line[] = [];
	for (const op of ops) {
		const old = op === "+" ? undefined : left[i++];
		const now = op === "-" ? undefined : right[j++];
		// Git can normalize line endings. Only exact displayed bytes are context.
		if (op === "=" && old !== undefined && old === now) {
			rows.push(...pending, { change: "same", text: old });
			pending.length = 0;
		} else {
			if (old !== undefined) rows.push({ change: "remove", text: old });
			if (now !== undefined) pending.push({ change: "add", text: now });
		}
	}
	return rows.concat(pending);
}
