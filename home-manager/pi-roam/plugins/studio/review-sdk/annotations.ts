import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { Comparison, FileResource, MediaSelection, RenderProps } from "./contract.web.ts";
import { REGION_SCALE, type Box } from "./media.ts";
import type { Side } from "@earendil-works/pi-roam/v1/vcs";
import type { ReactNode } from "react";
import type { DiffRow, ParsedPatch } from "./patch.ts";

// The host owns the snapshot. Reuse it for pure layout changes only.
export type Surface = Readonly<
	{ session: SessionId } & (
		| { kind: "source"; resource: FileResource; patch: ParsedPatch }
		| { kind: "diff"; resource: Comparison; patch: ParsedPatch; previous?: string }
		| { kind: "media"; resource: FileResource; hash: string; page: number }
	)
>;
type Lines = { from: number; to: number };
export type Target =
	| ({ kind: "source" } & Lines)
	| ({ kind: "diff"; side: "old" | "new" } & Lines)
	| { kind: "media"; hash: string; page: number; box: Box };
export type Selection =
	| { target: Exclude<Target, { kind: "media" }>; lines: readonly string[] }
	| { target: Extract<Target, { kind: "media" }>; extract: Pick<MediaSelection, "text" | "snapshot"> };
export type Placement =
	{ kind: "inline"; row: number } | { kind: "overlay"; box: Box } | { kind: "other-page" | "stale" | "unavailable" };

// These are projections of already resolved anchors, not persistent storage IDs.
export function projector(surface: Surface) {
	const index = { old: new Map<number, number>(), new: new Map<number, number>() };
	if (surface.kind !== "media")
		surface.patch.rows.forEach((r, i) => {
			if (r.kind !== "line") return;
			for (const side of ["old", "new"] as const) if (r[side] !== undefined) index[side].set(r[side], i);
		});
	return (target: Target): Placement => {
		const unavailable = { kind: "unavailable" } as const;
		if (target.kind !== surface.kind) return unavailable;
		if (target.kind === "media") {
			if (surface.kind !== "media") return unavailable;
			const { page, box } = target;
			if (
				!Number.isSafeInteger(page) ||
				page < 1 ||
				![box.left, box.top, box.right, box.bottom].every((n) => Number.isInteger(n) && n >= 0 && n <= REGION_SCALE) ||
				box.left >= box.right ||
				box.top >= box.bottom
			)
				return unavailable;
			if (target.hash !== surface.hash) return { kind: "stale" };
			return page === surface.page ? { kind: "overlay", box } : { kind: "other-page" };
		}
		const { from, to } = target;
		const side = target.kind === "source" ? "new" : target.side;
		if (side !== "old" && side !== "new") return unavailable;
		const rows = index[side];
		if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to - from >= rows.size)
			return unavailable;
		// Never imply a quote includes hidden hunk gaps. Opposite-side lines are harmless.
		for (let line = from; line <= to; line++) if (!rows.has(line)) return unavailable;
		return { kind: "inline", row: rows.get(to)! };
	};
}

// Host-issued provider handles are unique per mount. A stable ID alone is not
// enough: a late callback may outlive removal and reinstallation of that ID.
export type Provider = Readonly<{ id: string; writable: boolean }>;
export type Mark = { id: string; quote?: readonly string[] } & (
	{ target: Target } | { apart: "stale" | "unavailable" }
);
export type Batch = { surface: Surface; marks: readonly Mark[] };
export function compose(
	surface: Surface,
	order: readonly Provider[],
	batches: ReadonlyMap<Provider, Batch>,
	resolve = projector(surface),
) {
	const placed = new Map<string, Placement>();
	const rejected: string[] = [];
	for (const provider of order) {
		const batch = batches.get(provider);
		if (batch?.surface !== surface) continue;
		const local = new Map<string, Placement>();
		try {
			for (const mark of batch.marks) {
				const { id } = mark;
				if (typeof id !== "string" || !id || local.has(id)) throw new Error("invalid mark ID");
				if ("apart" in mark) local.set(id, { kind: mark.apart });
				else if (mark.quote?.length && surface.kind !== "media" && mark.target.kind === surface.kind) {
					const side = mark.target.kind === "source" ? "new" : mark.target.side;
					const row = rowOf(surface.patch.rows, { side, endLine: mark.target.to, quote: mark.quote });
					local.set(id, row === undefined ? { kind: "stale" } : { kind: "inline", row });
				} else local.set(id, resolve(mark.target));
			}
		} catch {
			rejected.push(provider.id);
			continue;
		}
		for (const [id, placement] of local) placed.set(JSON.stringify([provider.id, id]), placement);
	}
	return { placed, rejected };
}

// One instance per tab. A lease identifies an edit, not just a provider name.
export function coordinator<T extends object>(initial: T, providers: readonly Provider[], pin: () => () => void) {
	let surface = initial;
	const active = new Set(providers);
	let edit: { provider: Provider; controller: AbortController; release: () => void } | undefined;
	function end() {
		const current = edit;
		if (!current) return;
		edit = undefined;
		current.controller.abort();
		current.release();
	}
	return {
		register(provider: Provider) {
			active.add(provider);
		},
		start(provider: Provider, expected: T) {
			if (!active.has(provider) || !provider.writable || expected !== surface || edit) return;
			const current = { provider, controller: new AbortController(), release: pin() };
			edit = current;
			return {
				signal: current.controller.signal,
				current: () => edit === current,
				finish: () => {
					if (edit === current) end();
				},
			};
		},
		navigate(next: T) {
			if (edit) return false;
			surface = next;
			return true;
		},
		remove(provider: Provider) {
			active.delete(provider);
			if (edit?.provider === provider) end();
		},
		invalidate(next: T) {
			surface = next;
			end();
		},
	};
}

/** Match the full selection, never just its last line (often `}`).
 * If it moved, a unique contiguous match is required. */
export function rowOf(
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

// Resource-scoped controllers publish complete batches. The host projects them
// on each new patch/page, without handing providers the underlying document.
export type Lease = { signal: AbortSignal; current: () => boolean; finish: () => void };
export type Edit = { selection: Selection; lease: Lease; verify: (ctx: Context) => Promise<void> };
export type Decoration = Mark & { card: (placement: Placement) => ReactNode; marker?: ReactNode };
export type Layer = {
	marks: readonly Decoration[];
	toolbar?: ReactNode;
	focus?: { hash: string; page: number };
	tool?: { label: string; lineLimit?: number; extend?: boolean; render: (edit: Edit) => ReactNode };
};
export type Binding = {
	browser?: RenderProps["browser"];
	session: SessionId;
	resource: Comparison | FileResource;
	kind: Surface["kind"];
	signal: AbortSignal;
	publish: (layer: Layer | undefined) => void;
	pin: () => () => void;
	blocked: boolean;
};
