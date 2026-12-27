import type { Revision, VcsRange } from "@earendil-works/pi-roam/v1/vcs";

/** A range as the reader picked it: all changes, or revisions by id (`anchor` where Shift extends from). */
export type Picked =
	{ readonly kind: "all" } | { readonly kind: "revisions"; readonly anchor: string; readonly other: string };

/** Shift must never extend from an endpoint hidden by a stack refresh. */
export function currentPick(revisions: readonly Revision[], picked: Picked): Picked {
	if (
		picked.kind === "revisions" &&
		(!revisions.some((r) => r.revision === picked.anchor) || !revisions.some((r) => r.revision === picked.other))
	)
		return { kind: "all" };
	return picked;
}

/** The range `picked` names in `revisions` (all of them for `all`, or a pick no longer there); none without any. */
export function rangeOf(revisions: readonly Revision[], picked: Picked): VcsRange | undefined {
	const newest = revisions[0];
	const oldest = revisions.at(-1);
	if (newest === undefined || oldest === undefined) return undefined;
	if (picked.kind === "revisions") {
		const a = revisions.findIndex((revision) => revision.revision === picked.anchor);
		const b = revisions.findIndex((revision) => revision.revision === picked.other);
		// Newest first: the larger index is the older end.
		if (a !== -1 && b !== -1)
			return { from: revisions[Math.max(a, b)]!.revision, to: revisions[Math.min(a, b)]!.revision };
	}
	return { from: oldest.revision, to: newest.revision };
}
