import { Button, Checkbox, SegmentedControl, Text, TextArea } from "@earendil-works/elanor-react";
import { useEffect, useState, useRef } from "react";
import { appendedPath } from "@earendil-works/pi-roam/v1";
import {
	ChatBubbleIcon,
	OpenInNewIcon,
	SheetFrame,
	useAction,
	ErrorLine,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { InboxToken } from "./contract.web.ts";
import type { Comment, CommentId } from "./contract.ts";
import { EditorScope, ThreadCard, useEditors, useLinesText, type Review, type ReviewAccess } from "./comments.tsx";
import { LoadSlots, useLoad } from "../../review-sdk/load.ts";
import { threadsOf } from "./anchors.ts";
import { MAX_BATCH, MAX_INPUT, inputFor } from "./budget.ts";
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

type Tab = "drafts" | "threads" | "open" | "resolved";
export function Batch({
	can,
	comments,
	review,
	embedded,
	separateInbox,
}: {
	can: ReviewAccess;
	comments: readonly Comment[];
	review: Review;
	separateInbox?: boolean;
	embedded?: (row: Comment) => void;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const sheet = useSheet();
	const { register, blocked: editing } = useEditors();
	const afterClose = useRef<(() => void) | undefined>(undefined);
	const drafts = comments.filter((r) => r.state === "draft");
	// Never preselect drafts for delivery.
	const [chosen, setChosen] = useState<CommentId[]>([]);
	// A draft sent or removed from another surface must not block the remaining selection.
	const available = new Set(drafts.map((d) => d.comment));
	const ids = chosen.filter((id) => can.send && available.has(id));
	const [note, setNote] = useState("");
	// The persistent Inbox can outlive its entire selection. Never reuse a
	// previous batch's instructions when its last draft disappears elsewhere.
	function select(next: CommentId[]) {
		if (!next.length) setNote("");
		setChosen(next);
	}
	if (ids.length !== chosen.length) select(ids);
	const [tab, setTab] = useState<Tab>(embedded && !drafts.length ? "open" : "drafts");
	const action = useAction(review);
	const lines = useLinesText();
	const trigger = (
		<Button
			data-threads-batch=""
			density="compact"
			hierarchy={drafts.length ? "secondary" : "tertiary"}
			iconStart={<ChatBubbleIcon />}
			onClick={() => {
				if (separateInbox && side) return side.open(InboxToken);
				select([]);
				setTab(drafts.length ? "drafts" : "threads");
				sheet.open("review", {
					ended: () => {
						const run = afterClose.current;
						afterClose.current = undefined;
						run?.();
					},
				});
			}}
		>
			{drafts.length ? t("draftCount", drafts.length) : t("viewer")}
		</Button>
	);
	if (!embedded && !sheet.isOpen("review")) return trigger;
	const selected = drafts.filter((d) => ids.includes(d.comment));
	const input = selected.length === ids.length ? inputFor(selected, note) : undefined;
	const groups = new Map<string, Comment[]>();
	for (const row of drafts) {
		const a = row.anchor,
			key = JSON.stringify([a.machine, appendedPath(a.root, a.path)]);
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key)!.push(row);
	}
	const all = threadsOf(comments).reverse();
	const threads = embedded ? all.filter((t) => t.start.state === tab) : all;
	const send = async () => {
		const result = await action.run((ctx) => review.send({ ids: selected.map((c) => c.comment), note }, ctx));
		if (result.kind === "done") {
			setNote("");
			if (embedded) select([]);
			else sheet.close();
		}
	};
	const body = (
		<div className={styles.batch}>
			<SegmentedControl.Root<Tab>
				density="compact"
				aria-label={t("sheetTitle")}
				value={[tab]}
				onValueChange={([next]) => {
					if (next && !action.pending && !editing) setTab(next);
				}}
			>
				<SegmentedControl.Item value="drafts" disabled={editing || action.pending}>
					{t("draftsTab", drafts.length)}
				</SegmentedControl.Item>
				{embedded ? (
					<>
						<SegmentedControl.Item value="open">
							{t("openTab", all.filter((thread) => thread.start.state === "open").length)}
						</SegmentedControl.Item>
						<SegmentedControl.Item value="resolved">
							{t("doneTab", all.filter((thread) => thread.start.state === "resolved").length)}
						</SegmentedControl.Item>
					</>
				) : (
					<SegmentedControl.Item value="threads">{t("threadsTab", threads.length)}</SegmentedControl.Item>
				)}
			</SegmentedControl.Root>
			{tab !== "drafts" ? (
				<EditorScope value={register}>
					{editing && <Text className={styles.note}>{t("finishEditor")}</Text>}
					{!threads.length && <Text className={styles.note}>{t("emptyThreads")}</Text>}
					{threads.map((thread) => {
						const { machine, root, path, region } = thread.start.anchor;
						const full = appendedPath(root, path)!;
						return (
							<section key={thread.start.comment} className={styles.reviewGroup}>
								<Button
									density="compact"
									hierarchy="tertiary"
									iconEnd={<OpenInNewIcon />}
									title={full}
									disabled={editing || !side}
									onClick={() => {
										if (embedded) return embedded(thread.start);
										afterClose.current = () => side?.open(FilePane, { machine, path: full });
										sheet.close();
									}}
								>
									{path}
									{region && ` · ${t("page", region.page)}`}
								</Button>
								{region && <Preview row={thread.start} review={review} />}
								<ThreadCard can={can} thread={thread} review={review} apart="elsewhere" />
							</section>
						);
					})}
				</EditorScope>
			) : (
				<>
					{!drafts.length && <Text className={styles.note}>{t("emptyDrafts")}</Text>}
					{[...groups].map(([key, rows]) => {
						const { machine, root, path } = rows[0].anchor;
						const full = appendedPath(root, path)!;
						const count = rows.filter((d) => ids.includes(d.comment)).length;
						return (
							<section className={styles.reviewGroup} key={key}>
								<label className={styles.fileChoice} title={`${machine} · ${full}`}>
									<Checkbox.Root
										checked={count === rows.length}
										indeterminate={count > 0 && count < rows.length}
										disabled={!can.send || action.pending}
										onCheckedChange={(on) =>
											select(
												on
													? [...new Set([...ids, ...rows.map((d) => d.comment)])]
													: ids.filter((id) => !rows.some((r) => r.comment === id)),
											)
										}
									>
										<Checkbox.Indicator />
									</Checkbox.Root>
									<span className={styles.reviewPath}>{full}</span>
									<Text className={styles.note}>
										{count}/{rows.length}
									</Text>
								</label>
								{rows.map((d) => (
									<div key={d.comment}>
										{embedded && (
											<Button
												density="compact"
												hierarchy="tertiary"
												iconEnd={<OpenInNewIcon />}
												disabled={action.pending}
												onClick={() => embedded(d)}
											>
												{path}
											</Button>
										)}
										<label className={styles.draftChoice}>
											<Checkbox.Root
												checked={ids.includes(d.comment)}
												disabled={!can.send || action.pending}
												onCheckedChange={(on) =>
													select(on ? [...ids, d.comment] : ids.filter((id) => id !== d.comment))
												}
											>
												<Checkbox.Indicator />
											</Checkbox.Root>
											<span className={styles.draftBody}>
												{d.anchor.region && <Preview row={d} review={review} />}
												<span className={styles.draftLocation}>
													{d.authorName} ·
													{d.anchor.side === "old" ? `${t("oldSide")} · ` : ""}
													{d.anchor.region ? t("page", d.anchor.region.page) : lines(d.anchor.line, d.anchor.endLine)}
												</span>
												{d.body}
											</span>
										</label>
									</div>
								))}
							</section>
						);
					})}
					{can.send && drafts.length > 0 && (
						<div className={styles.reviewFoot}>
							<TextArea
								aria-label={t("instructions")}
								placeholder={t("instructions")}
								maxLength={1000}
								disabled={action.pending}
								value={note}
								onValueChange={setNote}
							/>
							<div className={styles.formActions}>
								<Text className={styles.budget}>
									{input
										? t("inputSize", input.length, MAX_INPUT)
										: selected.length
											? t("batchLimit", MAX_BATCH, MAX_INPUT)
											: t("selectDrafts")}
								</Text>
								<Button
									disabled={action.pending}
									hierarchy="tertiary"
									onClick={embedded ? () => select([]) : sheet.close}
								>
									{embedded ? t("clear") : t("cancel")}
								</Button>
								<Button disabled={!input || action.pending} onClick={() => void send()}>
									{action.pending ? t("working") : t("send", selected.length)}
								</Button>
							</div>
							<ErrorLine text={action.error} />
						</div>
					)}
				</>
			)}
		</div>
	);
	if (embedded) return body;
	return (
		<>
			{trigger}
			<SheetFrame
				title={t("sheetTitle")}
				onClose={() => {
					if (!action.pending && !editing) sheet.close();
				}}
			>
				{body}
			</SheetFrame>
		</>
	);
}
