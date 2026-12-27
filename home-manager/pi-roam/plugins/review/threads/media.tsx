import { appendedPath, lastName, parentPath, type FolderPath, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Text } from "@earendil-works/elanor-react";
import { use, useMemo, useState, useCallback, useRef } from "react";
import type { MediaSelection, RenderMedia } from "../review-sdk/contract.web.ts";
import { bounds } from "../review-sdk/media.ts";
import { clip } from "./budget.ts";
import { messages } from "./messages.ts";
import { useLoad } from "../review-sdk/load.ts";
import { Vcs, SNAPSHOT_MAX, type Comment } from "./contract.ts";
import { threadsOf } from "./anchors.ts";
import { CommentForm, ThreadCard, type Review } from "./comments.tsx";
import { Batch, RegionNavigation } from "./batch.tsx";
import styles from "./vcs.module.css";

export type RegionFocus = { comment: Comment["comment"]; region: NonNullable<Comment["anchor"]["region"]> };
type Target = { machine: MachineId; path: string; focus?: RegionFocus };

export function Media({ session, machine, path, focus, render }: Target & { session: SessionId; render: RenderMedia }) {
	const hold = useHeld(Vcs, { session }, ["comments"] as const);
	const blocked = use(RegionNavigation)?.blocked;
	const comments = hold.kind === "ready" ? hold.held.data.comments.rows : [];
	const threads = useMemo(
		() =>
			threadsOf(comments).filter(
				({ start: { anchor: a } }) => a.region && a.machine === machine && appendedPath(a.root, a.path) === path,
			),
		[comments, machine, path],
	);
	// A second jump to the same comment is a new navigation request, not a rerender.
	const destination = useMemo(() => focus && { hash: focus.region.hash, page: focus.region.page }, [focus]);
	const cards = useRef(new Map<string, HTMLDivElement>());
	// The destination may mount after the jump while PDF.js draws the requested page.
	const focused = useCallback(
		(target: HTMLButtonElement | null) => {
			if (!target || !focus) return;
			const frame = requestAnimationFrame(() => {
				target.focus({ preventScroll: true });
				target.scrollIntoView({ block: "center", inline: "center" });
			});
			return () => cancelAnimationFrame(frame);
		},
		[focus],
	);
	if (hold.kind !== "ready") return render();
	const review = hold.held.plain;
	return render({
		toolbar: <Batch comments={comments} review={review} />,
		blocked,
		focus: destination,
		annotate: (surface) => {
			const { hash, page } = surface;
			const here = threads.filter(({ start }) => {
				const region = start.anchor.region;
				return region?.hash === hash && region.page === page;
			});
			const outdated = threads.filter(({ start }) => start.anchor.region?.hash !== hash);
			return {
				overlay: (
					<>
						{here.map(({ start }, i) => (
							<div
								key={start.comment}
								className={styles.outline}
								style={bounds(start.anchor.region!)}
								data-state={start.state}
							>
								<button
									type="button"
									ref={start.comment === focus?.comment ? focused : undefined}
									title={start.body}
									onPointerDown={(e) => e.stopPropagation()}
									onClick={() => cards.current.get(start.comment)?.scrollIntoView({ block: "center" })}
								>
									{i + 1}
								</button>
							</div>
						))}
					</>
				),
				below: (
					<>
						{surface.selection && (
							<SelectionForm
								{...surface.selection}
								hash={hash}
								page={page}
								machine={machine}
								path={path}
								review={review}
							/>
						)}
						{here.map((thread, i) => (
							<div
								key={thread.start.comment}
								ref={(el) => {
									if (el) cards.current.set(thread.start.comment, el);
									else cards.current.delete(thread.start.comment);
								}}
							>
								<Text>#{i + 1}</Text>
								<ThreadCard thread={thread} review={review} />
							</div>
						))}
						{outdated.map((thread) => (
							<ThreadCard key={thread.start.comment} thread={thread} apart="outdated" review={review} />
						))}
					</>
				),
			};
		},
	});
}
export function SelectionForm({
	box,
	text: extract,
	signal,
	clear,
	snapshot,
	page,
	hash,
	machine,
	path,
	review,
}: MediaSelection & Target & { review: Review; page: number; hash: string; signal?: AbortSignal }) {
	const { t } = useMessages(messages);
	const [attach, setAttach] = useState(false);
	const quote = useLoad(extract ? box : undefined, async () => clip(await extract!(), 480));
	const text = quote.kind === "ready" && !quote.stale ? quote.value : "";
	return (
		<CommentForm
			options={(locked) =>
				text && (
					<label className={styles.attach}>
						<input type="checkbox" disabled={locked} checked={attach} onChange={(e) => setAttach(e.target.checked)} />{" "}
						{t("includeText")} {text}
					</label>
				)
			}
			label={t("askArea")}
			heading={t("shareArea", page)}
			review={review}
			onClose={clear}
			onSave={async (body, ctx) => {
				signal?.throwIfAborted();
				return review.source(
					{
						machine,
						root: parentPath(path)! as FolderPath,
						body,
						anchor: { path: lastName(path), side: "new", line: page, endLine: page, quote: [attach ? text : ""] },
						selection: { region: { ...box, page, hash }, data: snapshot(SNAPSHOT_MAX) },
					},
					ctx,
				);
			}}
		/>
	);
}
