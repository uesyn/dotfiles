import { Button, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { appendedPath } from "@earendil-works/pi-roam/v1";
import {
	ForumIcon,
	OpenInNewIcon,
	SheetFrame,
	ErrorLine,
	useMessages,
	useSheet,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { InboxToken } from "./contract.web.ts";
import type { Comment, CommentId } from "./contract.ts";
import { EditorScope, ThreadCard, useEditors, type Review, type ReviewAccess } from "./comments.tsx";
import { LoadSlots, useLoad } from "../../review-sdk/load.ts";
import { threadsOf } from "./anchors.ts";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

const previewSlots = new LoadSlots(3);
function Preview({ row, review }: { row: Comment; review: Review }) {
	const ref = useRef<HTMLSpanElement>(null);
	const [seen, setSeen] = useState(false);
	// Only load crops that stay near the viewport. Release them when they leave.
	useEffect(() => {
		let dwell: ReturnType<typeof setTimeout> | undefined;
		const observer = new IntersectionObserver(
			(entries) => {
				clearTimeout(dwell);
				if (entries.at(-1)?.isIntersecting) dwell = setTimeout(() => setSeen(true), 150);
				else setSeen(false);
			},
			{ rootMargin: "100% 0px" },
		);
		observer.observe(ref.current!);
		return () => {
			observer.disconnect();
			clearTimeout(dwell);
		};
	}, []);
	return (
		<span ref={ref} className={styles.preview}>
			{seen ? <PreviewImage row={row} review={review} /> : "…"}
		</span>
	);
}

// Unmount the load itself off screen: useLoad keeps its last successful answer.
function PreviewImage({ row, review }: { row: Comment; review: Review }) {
	const { t } = useMessages(messages);
	const thread = (row.parent || row.comment) as CommentId;
	const crop = useLoad(thread, (id, ctx) =>
		previewSlots.run(() => review.preview({ thread: id }, ctx), ctx.abortSignal),
	);
	return crop.kind === "ready" && !crop.stale ? (
		<img alt={t("savedSelection", row.anchor.region!.page)} src={`data:image/jpeg;base64,${crop.value.data}`} />
	) : crop.kind === "failed" ? (
		<ErrorLine text={crop.error} />
	) : (
		"…"
	);
}

type Tab = "all" | "open" | "resolved";
export function ThreadList({
	can,
	comments,
	review,
	embedded,
	separateInbox,
	placement,
	choose,
	pin,
}: {
	can: ReviewAccess;
	comments: readonly Comment[];
	review: Review;
	separateInbox?: boolean;
	placement?: (row: Comment) => string | undefined;
	pin?: () => () => void;
	choose?: (row: Comment) => (() => void) | undefined;
	embedded?: (row: Comment) => void;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const sheet = useSheet();
	const { register, blocked: editing } = useEditors();
	const afterClose = useRef<(() => void) | undefined>(undefined);
	const [tab, setTab] = useState<Tab>("all");
	const compact = useNarrowViewport() && !!placement;
	const count = comments.filter((c) => !c.parent && c.state !== "resolved").length;
	const trigger = (
		<Button
			data-threads-list=""
			aria-label={compact ? t("openTab", count) : undefined}
			density="compact"
			hierarchy="tertiary"
			iconStart={<ForumIcon />}
			onClick={() => {
				if (separateInbox && side) return side.open(InboxToken);
				setTab(placement ? "open" : "all");
				sheet.open("review", {
					ended: () => {
						const run = afterClose.current;
						afterClose.current = undefined;
						run?.();
					},
				});
			}}
		>
			{compact ? count : placement ? t("openTab", count) : t("viewer")}
		</Button>
	);
	const openSheet = sheet.isOpen("review");
	useLayoutEffect(() => (editing ? pin?.() : undefined), [editing, pin]);
	useEffect(() => {
		if (!embedded && !openSheet && editing) sheet.open("review");
	}, [embedded, openSheet, editing, sheet]);
	if (!embedded && !openSheet && !editing) return trigger;
	const all = threadsOf(comments).reverse();
	// An interrupted delivery (including a saved v3 comment) remains reachable
	// with its original ID. Never dispatch it simply because the inbox opened.
	const open = all.filter(({ start }) => start.state !== "resolved");
	const resolved = all.filter(({ start }) => start.state === "resolved");
	const threads = tab === "all" ? all : tab === "open" ? open : resolved;
	const body = (
		<div className={styles.threadList}>
			<SegmentedControl.Root<Tab>
				density="compact"
				aria-label={t("sheetTitle")}
				value={[tab]}
				onValueChange={([next]) => {
					if (next && !editing) setTab(next);
				}}
			>
				<SegmentedControl.Item value="all" disabled={editing}>
					{t("threadsTab", all.length)}
				</SegmentedControl.Item>
				<SegmentedControl.Item value="open" disabled={editing}>
					{t("openTab", open.length)}
				</SegmentedControl.Item>
				<SegmentedControl.Item value="resolved" disabled={editing}>
					{t("doneTab", resolved.length)}
				</SegmentedControl.Item>
			</SegmentedControl.Root>
			<EditorScope value={register}>
				{editing && <Text className={styles.note}>{t("finishEditor")}</Text>}
				{!threads.length && <Text className={styles.note}>{t("emptyThreads")}</Text>}
				{threads.map((thread) => {
					const { machine, root, path, region } = thread.start.anchor;
					const full = appendedPath(root, path)!;
					const pick = choose?.(thread.start);
					return (
						<section key={thread.start.comment} className={styles.reviewGroup}>
							<Button
								density="compact"
								hierarchy="tertiary"
								iconEnd={<OpenInNewIcon />}
								title={full}
								data-review-thread-file={choose ? path : undefined}
								disabled={editing || (choose ? !pick : !side)}
								onClick={() => {
									if (embedded) return embedded(thread.start);
									afterClose.current = pick ?? (() => side?.open(FilePane, { machine, path: full }));
									sheet.close();
								}}
							>
								{path}
								{region && ` · ${t("page", region.page)}`}
							</Button>
							{placement && <small>{placement(thread.start)}</small>}
							{region && <Preview row={thread.start} review={review} />}
							<ThreadCard can={can} thread={thread} review={review} apart="elsewhere" />
						</section>
					);
				})}
			</EditorScope>
		</div>
	);
	if (embedded) return body;
	return (
		<>
			{trigger}
			<SheetFrame
				title={t("sheetTitle")}
				onClose={() => {
					if (!editing) sheet.close();
				}}
			>
				{body}
			</SheetFrame>
		</>
	);
}
