import { Button } from "@earendil-works/elanor-react";
import { type SessionId, appendedPath, lastName, parentPath, pathBelow } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	plugin,
	useHeld,
	useMessages,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type FileIndexProps, type ReviewThreadsProps, Viewer, useOpenFile } from "../../review-sdk/contract.web.ts";
import type { Binding, Decoration, Edit, Mark } from "../../review-sdk/annotations.ts";
import { bounds } from "../../review-sdk/media.ts";
import { threadedPaths, threadsByFile, threadsOf } from "./anchors.ts";
import { ThreadList } from "./thread-list.tsx";
import { EditorScope, ThreadCard, CommentForm, useReviewAccess, type Review } from "./comments.tsx";
import { type Comment, Vcs, QUOTE_LINES_MAX } from "./contract.ts";
import { SelectionForm, type RegionFocus } from "./media.tsx";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

const fields = ["comments"] as const;
export function ThreadIndex({ session, machine, folder, children }: FileIndexProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Vcs, { session }, fields);
	const rows = hold.kind === "ready" ? hold.held.data.comments.rows : undefined;
	const counts = useMemo(() => rows && threadedPaths(rows, machine, folder), [rows, machine, folder]);
	return children(
		counts,
		hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? t("unavailable") : undefined,
	);
}

const jump = plugin("uesyn.threads").pageSlot<string>("jump", { initial: "" });
export function Inbox({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const can = useReviewAccess(session);
	const [, target] = usePageSlot(jump, JSON.stringify([side?.area, session]));
	const viewer = useRegistry(SessionParts)?.some((p) => p.slot === "side" && p.part === Viewer.part);
	const open = useOpenFile();
	function locate(row: Comment) {
		const { machine, root, path, range } = row.anchor;
		const full = appendedPath(root, path);
		if (!full) return;
		if (viewer) target(row.parent || row.comment);
		if (viewer && range.from !== "source" && !range.to.startsWith("review:"))
			side?.open(Viewer, { kind: "diff", machine, root, path, range });
		else open(machine, full);
	}
	const hold = useHeld(Vcs, { session }, fields);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind !== "ready") return <>{t("loading")}</>;
	return (
		<div className={styles.fileScroll} data-threads-inbox="">
			<ThreadList
				can={can}
				key={session}
				embedded={locate}
				review={hold.held.plain}
				comments={hold.held.data.comments.rows}
			/>
		</div>
	);
}

// Only this controller reads Threads data. The host owns all three renderers.
export function ThreadAnnotations({ session, resource, kind, publish, blocked, pin, browser }: Binding) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const can = useReviewAccess(session);
	const { machine, path } = resource;
	const [id, target] = usePageSlot(jump, JSON.stringify(browser
		? [side?.area, session, machine, browser.folder]
		: [side?.area, session]));
	const hold = useHeld(Vcs, { session }, fields);
	const comments = hold.kind === "ready" ? hold.held.data.comments.rows : undefined;
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const [focus, setFocus] = useState<RegionFocus>();
	const destination = useMemo(() => focus && { hash: focus.region.hash, page: focus.region.page }, [focus]);
	const cards = useRef(new Map<string, HTMLDivElement>());
	const shown = usePaneShown();
	const threads = useMemo(() => {
		if (!comments) return [];
		if (resource.kind === "diff") return threadsByFile(comments, resource.root, machine).get(path) ?? [];
		return threadsOf(comments).filter(
			({ start: { anchor: a } }) =>
				!!a.region === (kind === "media") && a.machine === machine && appendedPath(a.root, a.path) === path,
		);
	}, [resource, kind, machine, path, comments]);
	const focused = useCallback(
		(node: HTMLButtonElement | null) => {
			if (!node || !focus) return;
			const frame = requestAnimationFrame(() => {
				node.focus({ preventScroll: true });
				node.scrollIntoView({ block: "center", inline: "center" });
			});
			return () => cancelAnimationFrame(frame);
		},
		[focus],
	);
	useEffect(() => {
		if (!id || blocked || !shown) return;
		const start = threads.find((t) => t.start.comment === id)?.start;
		if (!start) return;
		const a = start.anchor;
		if (
			resource.kind === "diff"
				? a.range.from !== resource.range.from || a.range.to !== resource.range.to
				: !browser && a.range.from !== "source"
		)
			return;
		if (a.region) {
			setFocus({ comment: start.comment, region: a.region });
			target("");
		} else if (cards.current.get(id)?.getClientRects().length) {
			cards.current.get(id)?.scrollIntoView({ block: "center" });
			target("");
		}
	}, [threads, id, shown, blocked, resource, target, browser]);
	useLayoutEffect(() => {
		if (!review || !comments) {
			publish(undefined);
			return;
		}
		const marks = threads.map(({ start, replies }, i): Decoration => {
			const { anchor: a, comment } = start;
			const region = a.region;
			const old = kind === "source" && a.side === "old";
			const outside =
				resource.kind === "diff" &&
				resource.reviewFolder &&
				a.range.to.startsWith("review:") &&
				a.range.from !== resource.range.from;
			const changed =
				resource.kind === "diff" &&
				a.range.to.startsWith("review:") &&
				(a.range.from !== resource.range.from || a.range.to !== resource.range.to);
			const position: Mark = changed
				? { id: comment, apart: "stale" }
				: region
					? { id: comment, target: { kind: "media", hash: region.hash, page: region.page, box: region } }
					: old
						? { id: comment, apart: "unavailable" }
						: {
								id: comment,
								quote: a.quote,
								target:
									kind === "diff"
										? { kind: "diff", side: a.side, from: a.line, to: a.endLine }
										: { kind: "source", from: a.line, to: a.endLine },
							};
			return {
				...position,
				marker: region && (
					<div className={styles.outline} style={bounds(region)} data-state={start.state}>
						<Button
							density="compact"
							ref={focus?.comment === comment ? focused : undefined}
							title={start.body}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={() => cards.current.get(comment)?.scrollIntoView({ block: "center" })}
						>
							{i + 1}
						</Button>
					</div>
				),
				card: (placement) => (
					<div
						ref={(node) => {
							if (!node) {
								cards.current.delete(comment);
								return;
							}
							cards.current.set(comment, node);
							if (shown && !blocked && id === comment && !region) {
								const frame = requestAnimationFrame(() => {
									if (node.getClientRects().length) {
										node.scrollIntoView({ block: "center" });
										target("");
									}
								});
								return () => {
									cancelAnimationFrame(frame);
									cards.current.delete(comment);
								};
							}
						}}
					>
						{!browser && old && !a.range.to.startsWith("review:") && (
							<Button
								density="compact"
								data-threads-open-changes=""
								onClick={() =>
									side?.open(Viewer, { kind: "diff", machine, root: a.root, path: a.path, range: a.range })
								}
							>
								{t("changes")}
							</Button>
						)}
						{region && placement.kind === "overlay" && <small>#{i + 1}</small>}
						{outside && <small>{t("outsideRange")}</small>}
						<EditorScope value={pin}>
							<ThreadCard
								can={can}
								review={review}
								thread={{ start, replies }}
								apart={
									old || outside
										? "elsewhere"
										: placement.kind === "stale" || placement.kind === "unavailable"
											? "outdated"
											: undefined
								}
							/>
						</EditorScope>
					</div>
				),
			};
		});
		publish({
			marks,
			focus: destination,
			toolbar:
				resource.kind === "diff" && resource.reviewFolder ? null : (
					<ThreadList
						can={can}
						separateInbox={!browser}
						comments={comments}
						review={review}
						pin={pin}
						choose={browser && (({ anchor, comment }) => {
							const full = appendedPath(anchor.root, anchor.path);
							if (anchor.machine !== machine || !full || !pathBelow(browser.folder, full)?.length) return;
							return () => {
								target(comment);
								browser.onOpen(full);
							};
						})}
					/>
				),
			tool: !can.send
				? undefined
				: {
						label: t("comment"),
						lineLimit: QUOTE_LINES_MAX,
						extend: true,
						render: (edit) => <NewAnnotation edit={edit} resource={resource} review={review} />,
					},
		});
	}, [
		t,
		can,
		comments,
		review,
		threads,
		browser,
		resource,
		kind,
		machine,
		pin,
		publish,
		side,
		focus,
		focused,
		destination,
		shown,
		blocked,
		id,
		target,
	]);
	return null;
}
function NewAnnotation({
	edit: { selection, lease, verify },
	resource,
	review,
}: {
	edit: Edit;
	resource: Binding["resource"];
	review: Review;
}) {
	const { t } = useMessages(messages);
	const { machine, path } = resource;
	if ("extract" in selection) {
		const { page, box, hash } = selection.target;
		return (
			<SelectionForm
				{...selection.extract}
				page={page}
				hash={hash}
				box={box}
				machine={machine}
				path={path}
				review={review}
				clear={lease.finish}
				signal={lease.signal}
			/>
		);
	}
	const { target, lines } = selection;
	const tooBig = lines.length > QUOTE_LINES_MAX || lines.some((line) => line.length > 4000);
	return (
		<CommentForm
			label={t("askLines")}
			heading={tooBig ? t("selectionLimit", QUOTE_LINES_MAX) : t("selectedLines", target.from, target.to)}
			review={review}
			onClose={lease.finish}
			onSave={
				tooBig
					? undefined
					: async (body, ctx) => {
							await verify(ctx);
							lease.signal.throwIfAborted();
							const anchor = { line: target.from, endLine: target.to, quote: [...lines] };
							if (resource.kind === "diff" && target.kind === "diff")
								return review.comment(
									{
										at: { machine, folder: resource.reviewFolder ?? resource.root },
										anchor: { ...anchor, path, side: target.side, range: resource.range },
										body,
									},
									ctx,
								);
							if (resource.kind !== "file" || target.kind !== "source") throw new Error(t("selectionGone"));
							return review.source(
								{
									machine,
									root: parentPath(path)!,
									anchor: { ...anchor, path: lastName(path), side: "new" },
									body,
								},
								ctx,
							);
						}
			}
		/>
	);
}

export function RangeThreads({ session, machine, root, base, partial, versions, openFile, pin }: ReviewThreadsProps) {
	const hold = useHeld(Vcs, { session }, fields);
	const can = useReviewAccess(session);
	const { t } = useMessages(messages);
	if (hold.kind !== "ready") return null;
	function placement({ anchor: a }: Comment) {
		if (!a.range.to.startsWith("review:")) return;
		if (a.machine !== machine || a.root !== root || a.range.from !== base) return t("outsideRange");
		if (!versions.has(a.path)) return t(partial ? "notVerified" : "outsideRange");
		const version = versions.get(a.path);
		if (!version) return t("notVerified");
		if (version !== a.range.to) return t("outdated");
	}
	return (
		<ThreadList
			can={can}
			comments={hold.held.data.comments.rows}
			review={hold.held.plain}
			placement={placement}
			pin={pin}
			choose={(row) => {
				const a = row.anchor;
				return a.machine === machine && a.root === root && versions.get(a.path) ? () => openFile(a.path) : undefined;
			}}
		/>
	);
}
