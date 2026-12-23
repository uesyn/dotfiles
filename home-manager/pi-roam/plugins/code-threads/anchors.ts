// Where a review's threads show in a file's diff (`placeThreads`): a thread is found by its anchor's last line on its
// side, at its number when that line's text is still the anchor's, else wherever the anchor's lines stand together on
// that side; a thread found nowhere is outdated (its lines changed or left the range), listed apart rather than lost.

import type { Comment, Side } from "./contract.ts";
import type { DiffRow } from "./patch.ts";

/** A thread: its first comment (which holds the anchor) and its replies, oldest first. */
export type Thread = { readonly start: Comment; readonly replies: readonly Comment[] };

/** Where a file's threads show: after which row (by index), and the ones found nowhere. */
export type Placed = {
	readonly at: ReadonlyMap<number, readonly Thread[]>;
	readonly outdated: readonly Thread[];
};

/** `comments` as threads, in the order their first comments were written. */
export function threadsOf(comments: readonly Comment[]): Thread[] {
	const starts: Comment[] = [];
	const replies = new Map<string, Comment[]>();
	for (const comment of comments) {
		if (comment.parent === "") starts.push(comment);
		else {
			const list = replies.get(comment.parent) ?? [];
			list.push(comment);
			replies.set(comment.parent, list);
		}
	}
	return starts.map((start) => ({ start, replies: replies.get(start.comment) ?? [] }));
}

/** Where `threads` (a file's) show among `rows` (see the file's head). */
export function placeThreads(rows: readonly DiffRow[], threads: readonly Thread[]): Placed {
	const at = new Map<number, Thread[]>();
	const outdated: Thread[] = [];
	for (const thread of threads) {
		const row = rowOf(rows, thread.start.anchor);
		if (row === undefined) {
			outdated.push(thread);
			continue;
		}
		const list = at.get(row) ?? [];
		list.push(thread);
		at.set(row, list);
	}
	return { at, outdated };
}

/** Match the full selection, never just its last line (often `}`).
 * If it moved, a unique contiguous match is required. */
function rowOf(
	rows: readonly DiffRow[],
	anchor: { readonly side: Side; readonly endLine: number; readonly quote: readonly string[] },
): number | undefined {
	const { side, endLine, quote } = anchor;
	const onSide: number[] = [];
	let candidate: number | undefined;
	let ambiguous = false;
	for (const [i, row] of rows.entries()) {
		if (row.kind !== "line" || row[side] === undefined) continue;
		if (!quote.length) {
			if (row[side] === endLine) return i;
			continue;
		}
		onSide.push(i);
		if (row.text !== quote.at(-1) || onSide.length < quote.length) continue;
		const first = row[side] - quote.length + 1;
		if (
			!quote.every((line, j) => {
				const other = rows[onSide[onSide.length - quote.length + j]];
				return other.kind === "line" && other[side] === first + j && other.text === line;
			})
		)
			continue;
		if (row[side] === endLine) return i;
		if (candidate !== undefined) ambiguous = true;
		candidate = i;
	}
	return ambiguous ? undefined : candidate;
}
