// One file's unified diff read into rows (`parsePatch`): its hunks'
// heads, and its lines, each with its number on the old side, the new side or both. Every backend writes this form
// (git's `diff --git` head, `---`/`+++`, `@@` hunks, `\ No newline at end of file`), so the page reads it once for all.
// Each side's code is gathered too (`old`, `new`): the page colors a side as one text, so a comment or a string that
// opens on one line colors the lines after it on that side alone.

/** How a line changed: kept (on both sides), added (new side only) or removed (old side only). */
export type Change = "same" | "add" | "remove";

export type Gap = {
	readonly newStart: number;
	readonly id: number;
	readonly position: "start" | "middle" | "end";
	readonly remaining: number | undefined;
};

/** A row of a parsed patch: a hunk's head, or a line of code. */
export type DiffRow =
	| {
			readonly kind: "hunk";
			readonly gap?: Gap | undefined;
			/** Where the hunk starts on each side (1-based), and the text after its `@@` (a function's name). */
			readonly oldStart: number;
			readonly newStart: number;
			readonly section: string;
	  }
	| {
			readonly kind: "line";
			readonly change: Change;
			/** Its number on the old side (kept and removed lines) and on the new side (kept and added lines). */
			readonly old: number | undefined;
			readonly new: number | undefined;
			readonly text: string;
			/** Its index in its sides' code (`ParsedPatch.old`, `.new`). */
			readonly oldIndex: number | undefined;
			readonly newIndex: number | undefined;
			/** The file ends after it without a newline on its side. */
			readonly noNewline: boolean;
	  };

/** One file's patch, read: its rows, and each side's code (the lines of its rows on that side, in order). */
export type ParsedPatch = {
	readonly rows: readonly DiffRow[];
	readonly old: readonly string[];
	readonly new: readonly string[];
};

/** A hunk's head: `@@ -a[,b] +c[,d] @@ section`. */
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

/** Reads `text`, one file's unified diff (the first file's, if it holds several). */
export function parsePatch(text: string): ParsedPatch {
	const rows: DiffRow[] = [];
	const old: string[] = [];
	const added: string[] = [];
	const lines = text.split("\n");
	// A diff ends with a newline: the empty text after it is no line.
	if (lines.at(-1) === "") lines.pop();
	let at = 0;
	while (at < lines.length && !lines[at]!.startsWith("@@")) at++;
	let oldNumber = 0;
	let newNumber = 0;
	for (; at < lines.length; at++) {
		const line = lines[at]!;
		if (line.startsWith("diff --git ")) break;
		const hunk = HUNK.exec(line);
		if (hunk !== null) {
			oldNumber = Number(hunk[1]);
			newNumber = Number(hunk[2]);
			rows.push({ kind: "hunk", oldStart: oldNumber, newStart: newNumber, section: hunk[3] ?? "" });
			continue;
		}
		if (line.startsWith("\\")) {
			// `\ No newline at end of file`: about the line before it.
			const last = rows.at(-1);
			if (last?.kind === "line") rows[rows.length - 1] = { ...last, noNewline: true };
			continue;
		}
		const sign = line[0];
		const code = line.slice(1);
		if (sign === "+") {
			rows.push(lineRow("add", undefined, newNumber++, code, undefined, added.push(code) - 1));
		} else if (sign === "-") {
			rows.push(lineRow("remove", oldNumber++, undefined, code, old.push(code) - 1, undefined));
		} else if (sign === " " || line === "") {
			rows.push(lineRow("same", oldNumber++, newNumber++, code, old.push(code) - 1, added.push(code) - 1));
		}
	}
	return { rows, old, new: added };
}

/** A line's row. */
function lineRow(
	change: Change,
	oldNumber: number | undefined,
	newNumber: number | undefined,
	text: string,
	oldIndex: number | undefined,
	newIndex: number | undefined,
): DiffRow {
	return { kind: "line", change, old: oldNumber, new: newNumber, text, oldIndex, newIndex, noNewline: false };
}

/** One numbered new-side row per line, including a final empty line. */
export function sourceLines(text: string): ParsedPatch {
	const lines = text.split(/\r?\n/);
	return {
		new: lines,
		old: [],
		rows: lines.map((text, i) => ({
			kind: "line",
			change: "same",
			old: undefined,
			new: i + 1,
			text,
			newIndex: i,
			oldIndex: undefined,
			noNewline: false,
		})),
	};
}
