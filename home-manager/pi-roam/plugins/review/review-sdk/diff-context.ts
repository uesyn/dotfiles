import type { DiffRow, Gap, ParsedPatch } from "./patch.ts";

export const STEP = 20;
export type Direction = "up" | "down" | "all";
type Amount = { up: number; down: number };
export type Expansion = ReadonlyMap<number, Amount>;

export function expand(current: Expansion, gap: Gap, direction: Direction): Expansion {
	const amount = { up: 0, down: 0, ...current.get(gap.id) };
	if (direction === "all") amount[gap.position === "start" ? "up" : "down"] += gap.remaining ?? 0;
	else amount[direction] += STEP;
	return new Map(current).set(gap.id, amount);
}

// A full Git patch has one hunk. Only unchanged lines may be missing from the
// compact patch. Never splice two different versions of a working tree together.
export function matchesPatch(base: ParsedPatch, full: ParsedPatch): boolean {
	const head = full.rows[0];
	if (head?.kind !== "hunk" || head.oldStart !== 1 || head.newStart !== 1) return false;
	let at = 1;
	for (const row of base.rows) {
		if (row.kind === "hunk") {
			while (true) {
				const next = full.rows[at];
				if (next?.kind !== "line") return false;
				if ((next.old ?? row.oldStart) === row.oldStart && (next.new ?? row.newStart) === row.newStart) break;
				if (next.change !== "same") return false;
				at++;
			}
			continue;
		}
		const line = full.rows[at++];
		if (
			line?.kind !== "line" ||
			line.old !== row.old ||
			line.new !== row.new ||
			line.text !== row.text ||
			line.noNewline !== row.noNewline
		)
			return false;
	}
	for (; at < full.rows.length; at++) {
		const line = full.rows[at]!;
		if (line.kind !== "line" || line.change !== "same") return false;
	}
	return true;
}

// Keep original line numbers for anchors, but index colors by the visible text.
// Gap ids are compact row offsets, stable even when two hunks join.
export function withContext(base: ParsedPatch, full?: ParsedPatch, expanded?: Expansion): ParsedPatch {
	const rows: DiffRow[] = [];
	const old: string[] = [],
		added: string[] = [];
	let nextOld = 1,
		nextNew = 1,
		cursor = 1;
	function append(line: Extract<DiffRow, { kind: "line" }>) {
		rows.push({
			...line,
			oldIndex: line.old === undefined ? undefined : old.push(line.text) - 1,
			newIndex: line.new === undefined ? undefined : added.push(line.text) - 1,
		});
	}
	function show(start: number, count: number) {
		for (let i = start; i < start + count; i++) {
			const line = full!.rows[i]!;
			if (line.kind === "line") append(line);
		}
	}
	for (let id = 0; id <= base.rows.length; id++) {
		const row = base.rows[id];
		if (row?.kind === "line") {
			if (row.old !== undefined) nextOld = row.old + 1;
			if (row.new !== undefined) nextNew = row.new + 1;
			if (full) append(row);
			else rows.push(row);
			cursor++;
			continue;
		}
		const position = !row ? "end" : id === 0 ? "start" : "middle";
		const size = row ? row.oldStart - nextOld : full ? full.rows.length - cursor : undefined;
		const amount = full && expanded?.get(id);
		const down = Math.min(size ?? 0, amount?.down ?? 0);
		const up = Math.min((size ?? 0) - down, amount?.up ?? 0);
		const remaining = size === undefined ? undefined : size - down - up;
		show(cursor, down);
		if (remaining !== 0 || position === "start") {
			const newStart = (row?.newStart ?? nextNew) - up;
			rows.push({
				kind: "hunk",
				oldStart: (row?.oldStart ?? nextOld) - up,
				newStart,
				section: up ? "" : (row?.section ?? ""),
				gap: remaining === 0 ? undefined : { id, position, remaining, newStart },
			});
		}
		cursor += size ?? 0;
		show(cursor - up, up);
	}
	return full ? { notes: base.notes, rows, old, new: added } : { ...base, rows };
}
