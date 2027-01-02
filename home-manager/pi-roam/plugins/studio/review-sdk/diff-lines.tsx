// A file's diff drawn (`DiffLines`): its rows unified (one column, old and new numbers in the gutter) or split (the old
// side left, the new side right, removed and added lines paired), each side colored as one text with the page's Shiki
// where it shows (`useCodeColors`, the same colors as the File pane's text).
// The rows go through `CodeLines`, so only the blocks on screen take colors. A line number is a
// button: it selects that line of its side for a comment, Shift extends the selection. The review's threads and the
// comment being written show under the row they belong to.

import type { CodeToken } from "@earendil-works/elanor-react";
import { createPortal, CodeLines, type ShownLines, useCodeColors, useMessages } from "@earendil-works/pi-roam/v1/web";
import { memo, type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { STEP, type Direction } from "./diff-context.ts";
import { FileReading } from "./file-reading.ts";
import { useLineDrag } from "./drag.ts";
import type { Side } from "@earendil-works/pi-roam/v1/vcs";
import type { DiffRow, Gap, ParsedPatch } from "./patch.ts";
import { messages } from "./messages.ts";
import "./lines.css";

/** How a diff is laid out. */
export type Layout = "unified" | "split";

/** Lines of one side selected for a comment: `from` to `to` (1-based, both included). */
export type Selection = { readonly side: Side; readonly from: number; readonly to: number };

/** What `DiffLines` draws (see the file's head). */
export type DiffLinesProps = {
	/** Only Review snapshots opt into progressive rendering, not file or VCS panes. */
	readonly progressive?: boolean;
	readonly pinned?: number | undefined;
	readonly mark?: number;
	readonly limit?: number;
	readonly onExpand?: (gap: Gap, direction: Direction) => void;
	readonly expandDisabled?: boolean;
	readonly expandStatus?: string | undefined;
	readonly parsed: ParsedPatch;
	readonly language: string | undefined;
	readonly layout: Layout;
	readonly selection: Selection | undefined;
	readonly onSelect: (selection: Selection, extend: boolean) => void;
	/** What shows under patch row `row` (its threads, the comment being written): `null` for nothing. */
	readonly under: (row: number) => ReactNode;
	/** The rows something shows under: a row's look changes when this changes. */
	readonly underRows: ReadonlySet<number>;
};

/** A row as the split layout draws it: a hunk's head, or a pair of lines (either side may be empty). */
type SplitRow =
	| { readonly kind: "hunk"; readonly row: number }
	| { readonly kind: "pair"; readonly left: number | undefined; readonly right: number | undefined };

const EAGER_LINES = 1000;
const BLOCK = 64;
const PREFETCH = 2;

// Group unvisited lines as selectable, searchable text. Preserve the gutters' width
// and each line's height, including trailing blank lines. Hunk controls, annotations
// and editors have variable heights and always keep their regular components.
function plainRuns(rows: readonly DiffRow[], display: readonly SplitRow[] | undefined, under: ReadonlySet<number>) {
	const count = display?.length ?? rows.length;
	const runs = new Array<ReactNode>(count);
	const text = (index: number | undefined) => {
		const row = index === undefined ? undefined : rows[index];
		return row?.kind === "line" ? row.text : "";
	};
	for (let at = 0; at < count;) {
		const start = at;
		const end = Math.min(count, start + BLOCK - (start % BLOCK));
		const left: string[] = [], right: string[] = [];
		for (; at < end; at++) {
			const pair = display?.[at];
			if (pair === undefined) {
				if (rows[at]!.kind === "hunk" || under.has(at)) break;
				left.push(text(at));
			} else {
				if (pair.kind === "hunk" || (pair.left !== undefined && under.has(pair.left)) ||
					(pair.right !== undefined && under.has(pair.right))) break;
				left.push(text(pair.left));
				right.push(text(pair.right));
			}
		}
		if (at === start) {
			at++;
			continue;
		}
		// Undefined means a regular row, null a continuation of the preceding run.
		runs.fill(null, start, at);
		runs[start] = (
			<div className="pi-review-lines-plain" style={{ minBlockSize: `${at - start}lh` }}>
				<span>{left.join("\n")}</span>
				{display && <span>{right.join("\n")}</span>}
			</div>
		);
	}
	return runs;
}

/** A file's diff (see the file's head). */
export const DiffLines = memo(function DiffLines(props: DiffLinesProps) {
	const { parsed, language, layout } = props;
	const reading = useContext(FileReading);
	const port = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!reading || !reading.initial.left) return;
		const node = port.current!;
		const observer = new ResizeObserver(() => {
			if (!node.clientWidth) return;
			node.scrollLeft = reading.initial.left;
			observer.disconnect();
		});
		observer.observe(node);
		return () => observer.disconnect();
	}, [reading]);
	const { preview, begin, badge } = useLineDrag(props);
	const visible = useMemo(() => (preview ? { ...props, selection: preview } : props), [preview, props]);
	const size = preview ? preview.to - preview.from + 1 : 0;
	const { rows } = parsed;
	const display = useMemo(() => (layout === "split" ? splitRows(rows) : undefined), [rows, layout]);
	const count = display?.length ?? rows.length;
	// `CodeLines` draws by index: one entry per row it draws (their text is ours to draw).
	const lines = useMemo(() => new Array<string>(count).fill(""), [count]);
	const [shown, setShown] = useState<ShownLines>();
	const plain = useMemo(() => {
		if (!props.progressive || rows.length <= EAGER_LINES) return;
		if (rows.reduce((n, row) => n + Number(row.kind === "line"), 0) <= EAGER_LINES) return;
		const keep = new Set(props.underRows);
		if (props.pinned !== undefined) {
			keep.add(rows.findIndex((row) => row.kind === "line" && row.new === props.pinned));
		}
		return plainRuns(rows, display, keep);
	}, [props.progressive, props.pinned, props.underRows, rows, display]);
	// Keep visited blocks for the life of the page. CodeLines reports display
	// coordinates, not source line numbers (especially important in split mode).
	const [visited, visit] = useState<ReadonlySet<number>>(() => new Set(Array.from({ length: PREFETCH + 1 }, (_, i) => i)));
	function show(range: ShownLines) {
		setShown(range);
		if (!plain) return;
		const first = Math.max(0, Math.floor(range.from / BLOCK) - PREFETCH);
		const end = Math.min(Math.ceil(count / BLOCK), Math.ceil(range.to / BLOCK) + PREFETCH);
		visit((previous) => {
			let next: Set<number> | undefined;
			for (let block = first; block < end; block++) {
				if (!previous.has(block)) (next ??= new Set(previous)).add(block);
			}
			return next ?? previous;
		});
	}
	const oldCode = useMemo(() => parsed.old.join("\n"), [parsed]);
	const newCode = useMemo(() => parsed.new.join("\n"), [parsed]);
	const oldColors = useCodeColors(oldCode, language, sideShown(rows, display, "oldIndex", shown));
	const newColors = useCodeColors(newCode, language, sideShown(rows, display, "newIndex", shown));
	const tokensOf = useCallback(
		(row: DiffRow, side: Side): readonly CodeToken[] | undefined => {
			if (row.kind !== "line") return undefined;
			const colors = side === "old" ? oldColors : newColors;
			const index = side === "old" ? row.oldIndex : row.newIndex;
			return index === undefined ? undefined : colors.lines[index - colors.from];
		},
		[oldColors, newColors],
	);
	const line = useCallback(
		(index: number) => {
			if (plain && plain[index] !== undefined && !visited.has(Math.floor(index / BLOCK))) return plain[index];
			return display === undefined ? (
				<UnifiedRow index={index} props={visible} tokensOf={tokensOf} />
			) : (
				<SplitLine props={visible} split={display[index]!} tokensOf={tokensOf} />
			);
		},
		[display, visible, tokensOf, plain, visited],
	);
	return (
		<div
			ref={port}
			onScroll={reading && ((event) => {
				if (event.currentTarget.clientWidth) reading.remember({ left: event.currentTarget.scrollLeft });
			})}
			className="pi-review-lines-diff"
			data-vcs-diff={layout}
			data-selectable=""
			data-dragging={preview?.side}
			onPointerDown={begin}
		>
			{preview &&
				createPortal(
					<div
						ref={badge}
						className="pi-review-lines-dragBadge"
						data-over={(props.limit && size > props.limit) || undefined}
					>
						L{preview.from}–{preview.to} · {size}
						{props.limit && ` / ${props.limit}`}
					</div>,
					document.body,
				)}
			<CodeLines colors={NO_COLORS} line={line} lines={lines} onShown={show} />
		</div>
	);
});

/** No colors for `CodeLines` itself: the rows draw their own from each side's. */
const NO_COLORS = { from: 0, lines: [] };

/** A row's tokens on a side, once colored. */
type TokensOf = (row: DiffRow, side: Side) => readonly CodeToken[] | undefined;

/** Patch row `index` in the unified layout, and what shows under it. */
function UnifiedRow({
	index,
	props,
	tokensOf,
}: {
	readonly index: number;
	readonly props: DiffLinesProps;
	readonly tokensOf: TokensOf;
}) {
	const row = props.parsed.rows[index]!;
	if (row.kind === "hunk") return <HunkRow row={row} props={props} />;
	const side: Side = row.change === "remove" ? "old" : "new";
	return (
		<>
			<div
				className="pi-review-lines-row"
				data-drag-row=""
				data-files-line-mark={row.new === props.mark ? props.mark : undefined}
				data-change={row.change}
				data-selected={selected(props.selection, row) || undefined}
			>
				<LineNumber number={row.old} onSelect={props.onSelect} side="old" />
				<LineNumber number={row.new} onSelect={props.onSelect} side="new" />
				<span aria-hidden="true" className="pi-review-lines-sign">
					{SIGNS[row.change]}
				</span>
				<Code row={row} tokens={tokensOf(row, side)} />
			</div>
			{props.underRows.has(index) ? <div className="pi-review-lines-under">{props.under(index)}</div> : null}
		</>
	);
}

/** A pair of rows in the split layout, and what shows under either. */
function SplitLine({
	split,
	props,
	tokensOf,
}: {
	readonly split: SplitRow;
	readonly props: DiffLinesProps;
	readonly tokensOf: TokensOf;
}) {
	const { rows } = props.parsed;
	if (split.kind === "hunk") {
		const row = rows[split.row]!;
		return row.kind === "hunk" ? <HunkRow row={row} props={props} /> : null;
	}
	const half = (index: number | undefined, side: Side) => {
		const row = index === undefined ? undefined : rows[index];
		if (row === undefined || row.kind !== "line") return <div className="pi-review-lines-half" data-change="empty" />;
		return (
			<div
				className="pi-review-lines-half"
				data-files-line-mark={row.new === props.mark ? props.mark : undefined}
				data-change={row.change}
				data-selected={(selected(props.selection, row) && props.selection?.side === side) || undefined}
			>
				<LineNumber number={row[side]} onSelect={props.onSelect} side={side} />
				<span aria-hidden="true" className="pi-review-lines-sign">
					{SIGNS[row.change]}
				</span>
				<Code row={row} tokens={tokensOf(row, side)} />
			</div>
		);
	};
	const under = [split.left, split.right].filter(
		(index, at, all): index is number => index !== undefined && props.underRows.has(index) && all.indexOf(index) === at,
	);
	return (
		<>
			<div className="pi-review-lines-pair" data-drag-row="">
				{half(split.left, "old")}
				{half(split.right, "new")}
			</div>
			{under.map((index) => (
				<div className="pi-review-lines-under" key={index}>
					{props.under(index)}
				</div>
			))}
		</>
	);
}

/** The signs of the changes, as a diff writes them. */
const SIGNS = { same: " ", add: "+", remove: "-" } as const;

/** A hunk's head: where it starts on each side, and its section (a function's name, as the diff found it). */
function HunkRow({ row, props }: { readonly row: Extract<DiffRow, { kind: "hunk" }>; readonly props: DiffLinesProps }) {
	const { t } = useMessages(messages);
	const { gap } = row;
	const count = gap?.remaining;
	function button(direction: Direction, label: string, icon: string) {
		return (
			<button
				type="button"
				className="pi-review-lines-expandContext"
				data-vcs-expand={direction}
				aria-label={label}
				title={label}
				disabled={props.expandDisabled}
				onClick={() => gap && props.onExpand?.(gap, direction)}
			>
				{icon}
			</button>
		);
	}
	return (
		<div className="pi-review-lines-hunk" data-vcs-hunk="">
			{gap && (
				<span className="pi-review-lines-gap">
					{gap.position !== "start" &&
						(count === undefined || count > STEP) &&
						button("down", t("below", STEP), "↓")}
					{count !== undefined &&
						(gap.position === "middle" || count <= STEP) &&
						button("all", t("allLines", count), `↕ ${count}`)}
					{gap.position !== "end" &&
						count !== undefined &&
						count > STEP &&
						button("up", t("above", STEP), "↑")}
					{props.expandStatus && <span role="status">{props.expandStatus}</span>}
				</span>
			)}
			{gap?.position !== "end" && (
				<span className="pi-review-lines-hunkHead">{`@@ -${row.oldStart} +${row.newStart} @@`}</span>
			)}
			{row.section === "" ? null : <span className="pi-review-lines-hunkSection">{row.section}</span>}
		</div>
	);
}

/** A line's number on `side`, a button that selects it for a comment (Shift: extends the selection). */
function LineNumber({
	number,
	side,
	onSelect,
}: {
	readonly number: number | undefined;
	readonly side: Side;
	readonly onSelect: DiffLinesProps["onSelect"];
}) {
	const { t } = useMessages(messages);
	if (number === undefined) return <span aria-hidden="true" className="pi-review-lines-number" />;
	return (
		<button
			aria-label={side === "old" ? t("selectOld", number) : t("selectNew", number)}
			className="pi-review-lines-number"
			data-vcs-line={`${side}:${number}`}
			onClick={(e) => {
				if (!e.detail) onSelect({ side, from: number, to: number }, e.shiftKey);
			}}
			type="button"
		>
			{number}
		</button>
	);
}

/** Show plain text until syntax colors are ready. */
function Code({
	row,
	tokens,
}: {
	readonly row: Extract<DiffRow, { kind: "line" }>;
	readonly tokens: readonly CodeToken[] | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<span className="pi-review-lines-code">
			{tokens?.map((token, index) => (
				<span key={index} style={{ color: token.color }}>
					{token.content}
				</span>
			)) ?? row.text}
			{row.noNewline ? <span className="pi-review-lines-noNewline" title={t("noNewline")} /> : null}
		</span>
	);
}

/** Whether `row` is among the selected lines. */
function selected(selection: Selection | undefined, row: Extract<DiffRow, { kind: "line" }>): boolean {
	if (selection === undefined) return false;
	const number = row[selection.side];
	return number !== undefined && number >= selection.from && number <= selection.to;
}

/** `rows` paired for the split layout: kept lines on both sides, a run of removed lines beside the added ones after it. */
function splitRows(rows: readonly DiffRow[]): SplitRow[] {
	const found: SplitRow[] = [];
	for (let at = 0; at < rows.length;) {
		const row = rows[at]!;
		if (row.kind === "hunk") {
			found.push({ kind: "hunk", row: at++ });
			continue;
		}
		if (row.change === "same") {
			found.push({ kind: "pair", left: at, right: at });
			at++;
			continue;
		}
		const removed: number[] = [];
		const added: number[] = [];
		while (at < rows.length) {
			const next = rows[at]!;
			if (next.kind !== "line" || next.change === "same") break;
			// A removal after additions starts a new run.
			if (next.change === "remove" && added.length > 0) break;
			(next.change === "remove" ? removed : added).push(at++);
		}
		for (let pair = 0; pair < Math.max(removed.length, added.length); pair++)
			found.push({ kind: "pair", left: removed[pair], right: added[pair] });
	}
	return found;
}

/** The lines of a side's code that the drawn rows `shown` hold (the first block's while `undefined`). */
function sideShown(
	rows: readonly DiffRow[],
	display: readonly SplitRow[] | undefined,
	index: "oldIndex" | "newIndex",
	shown: ShownLines | undefined,
): ShownLines | undefined {
	if (shown === undefined) return undefined;
	let from: number | undefined;
	let to = 0;
	const take = (row: DiffRow | undefined) => {
		if (row?.kind !== "line") return;
		const at = row[index];
		if (at === undefined) return;
		from = from === undefined ? at : Math.min(from, at);
		to = Math.max(to, at + 1);
	};
	const end = Math.min(shown.to, display?.length ?? rows.length);
	for (let drawn = shown.from; drawn < end; drawn++) {
		if (display === undefined) take(rows[drawn]);
		else {
			const split = display[drawn]!;
			if (split.kind === "pair") {
				take(split.left === undefined ? undefined : rows[split.left]);
				take(split.right === undefined ? undefined : rows[split.right]);
			}
		}
	}
	return from === undefined ? { from: 0, to: 0 } : { from, to };
}

// Independent of the visual row, so switching layouts does not unmount a form.
export function Slot({ node }: { node: HTMLElement }) {
	const attach = useCallback(
		(slot: HTMLDivElement | null) => {
			if (slot && node.parentElement !== slot) slot.replaceChildren(node);
		},
		[node],
	);
	return <div ref={attach} />;
}
