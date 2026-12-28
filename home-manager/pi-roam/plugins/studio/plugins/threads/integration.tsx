import { Button } from "@earendil-works/elanor-react";
import { type SessionId, appendedPath, lastName, parentPath, type FolderPath } from "@earendil-works/pi-roam/v1";
import { ErrorLine, NotAvailable, plugin, useHeld, useMessages, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type FileIndexProps, Viewer, useOpenFile } from "../../review-sdk/contract.web.ts";
import type { Binding, Decoration, Edit, Mark } from "../../review-sdk/annotations.ts";
import { bounds } from "../../review-sdk/media.ts";
import { threadedPaths, threadsByFile, threadsOf } from "./anchors.ts";
import { Batch } from "./batch.tsx";
import { EditorScope, ThreadCard, CommentForm, useReviewAccess, type Review } from "./comments.tsx";
import { type Comment, Vcs, QUOTE_LINES_MAX } from "./contract.ts";
import { SelectionForm, type RegionFocus } from "./media.tsx";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

const fields = ["comments"] as const;
export function ThreadIndex({ session, machine, folder, hidden, children }: FileIndexProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Vcs, { session }, fields);
	const rows = hold.kind === "ready" ? hold.held.data.comments.rows : undefined;
	const counts = useMemo(() => rows && threadedPaths(rows, machine, folder, hidden), [rows, machine, folder, hidden]);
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
		if (viewer && range.from !== "source") side?.open(Viewer, { kind: "diff", machine, root, path, range });
		else open(machine, full);
	}
	const hold = useHeld(Vcs, { session }, fields);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind !== "ready") return <>{t("loading")}</>;
	return (
		<div className={styles.fileScroll} data-threads-inbox="">
			<Batch can={can} key={session} embedded={locate} review={hold.held.plain} comments={hold.held.data.comments.rows} />
		</div>
	);
}

// Only this controller reads Threads data. The host owns all three renderers.
export function ThreadAnnotations({ session, resource, kind, publish, blocked, pin }: Binding) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const can = useReviewAccess(session);
	const { machine, path } = resource;
	const [id, target] = usePageSlot(jump, JSON.stringify([side?.area, session]));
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
				: a.range.from !== "source"
		)
			return;
		if (a.region) {
			setFocus({ comment: start.comment, region: a.region });
			target("");
		} else if (cards.current.get(id)?.getClientRects().length) {
			cards.current.get(id)?.scrollIntoView({ block: "center" });
			target("");
		}
	}, [threads, id, shown, blocked, resource, target]);
	useLayoutEffect(() => {
		if (!review || !comments) {
			publish(undefined);
			return;
		}
		const marks = threads.map(({ start, replies }, i): Decoration => {
			const { anchor: a, comment } = start;
			const region = a.region;
			const old = kind === "source" && a.side === "old";
			const position: Mark = region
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
						<button
							type="button"
							ref={focus?.comment === comment ? focused : undefined}
							title={start.body}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={() => cards.current.get(comment)?.scrollIntoView({ block: "center" })}
						>
							{i + 1}
						</button>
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
						{old && (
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
						<EditorScope value={pin}>
							<ThreadCard
								can={can}
								review={review}
								thread={{ start, replies }}
								apart={
									old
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
			toolbar: <Batch can={can} separateInbox comments={comments} review={review} />,
			tool: !can.send ? undefined : {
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
			heading={
				tooBig ? t("selectionLimit", QUOTE_LINES_MAX) : t("selectedLines", target.from, target.to)
			}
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
										at: { machine, folder: resource.root },
										anchor: { ...anchor, path, side: target.side, range: resource.range },
										body,
									},
									ctx,
								);
							if (resource.kind !== "file" || target.kind !== "source")
								throw new Error(t("selectionGone"));
							return review.source(
								{
									machine,
									root: parentPath(path)! as FolderPath,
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
