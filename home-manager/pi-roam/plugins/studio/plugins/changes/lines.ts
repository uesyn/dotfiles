import type { LatestView } from "../../review-sdk/latest.ts";
import type { DiffRow, ParsedPatch } from "../../review-sdk/patch.ts";

export type Line = { change: "same" | "add" | "remove"; text: string };
type Page = Pick<LatestView, "before" | "current" | "ops"> & Partial<Pick<LatestView, "gaps">>;
type Hole = LatestView["gaps"][number];

// Keep replacements in unified order. A folded context run ends the block
// just like a visible context line, but consumes no text on either side.
function walk({ before, current, ops, gaps = [] }: Page, emit: (line: Line) => void, fold: (gap: Hole) => void) {
	const split = (side: Page["current"]) => side.kind === "file" ? side.text.match(/[^\n]*\n|[^\n]+$/g) ?? [] : [];
	const left = split(before), right = split(current);
	let i = 0, j = 0, gap = 0;
	const pending: Line[] = [];
	function flush() {
		for (const line of pending) emit(line);
		pending.length = 0;
	}
	for (let at = 0; at <= ops.length; at++) {
		const hole = gaps[gap];
		if (hole?.at === at) {
			flush();
			fold(hole);
			gap++;
		}
		if (at === ops.length) break;
		const op = ops[at];
		const old = op === "+" ? undefined : left[i++];
		const now = op === "-" ? undefined : right[j++];
		// Git can normalize line endings. Only exact displayed bytes are context.
		if (op === "=" && old !== undefined && old === now) {
			flush();
			emit({ change: "same", text: old });
		} else {
			if (old !== undefined) emit({ change: "remove", text: old });
			if (now !== undefined) pending.push({ change: "add", text: now });
		}
	}
	flush();
}

export function pageLines(page: Page): Line[] {
	const rows: Line[] = [];
	walk(page, (line) => rows.push(line), () => {});
	return rows;
}

// Source numbers count hidden lines; syntax-color indices count only the
// transmitted text. No synthetic patch serialization or second diff needed.
export function pagePatch(page: Pick<LatestView, "oldStart" | "newStart" | "gaps"> & Page) {
	const rows: DiffRow[] = [], old: string[] = [], added: string[] = [];
	let left = page.oldStart, right = page.newStart, additions = 0, deletions = 0;
	if (page.gaps[0]?.at !== 0) rows.push({ kind: "hunk", oldStart: left, newStart: right, section: "" });
	walk(page, (line) => {
		const { change } = line;
		const noNewline = !line.text.endsWith("\n");
		const text = noNewline ? line.text : line.text.slice(0, -1);
		if (change === "add") additions++;
		if (change === "remove") deletions++;
		rows.push({
			kind: "line", change, text, noNewline,
			old: change === "add" ? undefined : left++, new: change === "remove" ? undefined : right++,
			oldIndex: change === "add" ? undefined : old.push(text) - 1,
			newIndex: change === "remove" ? undefined : added.push(text) - 1,
		});
	}, ({ at, id, count }) => {
		left += count;
		right += count;
		const position = at === 0 ? "start" : at === page.ops.length ? "end" : "middle";
		rows.push({
			kind: "hunk", oldStart: left, newStart: right, section: "",
			gap: { id, position, remaining: count, newStart: right },
		});
	});
	const patch: ParsedPatch = { rows, old, new: added };
	return { patch, additions, deletions };
}
