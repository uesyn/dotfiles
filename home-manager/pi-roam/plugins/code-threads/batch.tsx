import { Button, Checkbox, SegmentedControl, Text, TextArea } from "@earendil-works/elanor-react";
import { useState, useRef } from "react";
import { uuidv7, appendedPath } from "@earendil-works/pi-roam/v1";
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
import type { Comment, CommentId } from "./contract.ts";
import { ThreadCard, useLinesText, type Review } from "./comments.tsx";
import { threadsOf } from "./anchors.ts";
import { MAX_BATCH, MAX_INPUT, inputFor } from "./budget.ts";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

type Tab = "drafts" | "threads";
export function Batch({ comments, review }: { comments: readonly Comment[]; review: Review }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const sheet = useSheet();
	const afterClose = useRef<(() => void) | undefined>(undefined);
	const drafts = comments.filter((r) => r.state === "draft");
	const [ids, setIds] = useState<CommentId[]>([]);
	const [note, setNote] = useState("");
	const [tab, setTab] = useState<Tab>("drafts");
	const [request, setRequest] = useState("");
	const action = useAction(review);
	const lines = useLinesText();
	const select = (value: CommentId[]) => {
		setIds(value);
		setRequest(uuidv7());
	};
	const trigger = (
		<Button
			density="compact"
			hierarchy={drafts.length ? "secondary" : "tertiary"}
			iconStart={<ChatBubbleIcon />}
			onClick={() => {
				select(drafts.slice(0, MAX_BATCH).map((d) => d.comment));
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
	if (!sheet.isOpen("review")) return trigger;
	const selected = drafts.filter((d) => ids.includes(d.comment));
	const input = selected.length === ids.length ? inputFor(selected, note) : undefined;
	const groups = new Map<string, Comment[]>();
	for (const row of drafts) {
		const a = row.anchor,
			key = JSON.stringify([a.machine, appendedPath(a.root, a.path)]);
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key)!.push(row);
	}
	const threads = threadsOf(comments).reverse();
	const send = async () => {
		const result = await action.run((ctx) =>
			review.send({ ids: selected.map((c) => c.comment), requestId: request, note }, ctx),
		);
		if (result.kind === "done") {
			setNote("");
			sheet.close();
		}
	};
	return (
		<>
			{trigger}
			<SheetFrame title={t("sheetTitle")} onClose={sheet.close}>
				<div className={styles.batch}>
					<SegmentedControl.Root<Tab>
						density="compact"
						aria-label={t("sheetTitle")}
						value={[tab]}
						onValueChange={([next]) => {
							if (next) setTab(next);
						}}
					>
						<SegmentedControl.Item value="drafts">{t("draftsTab", drafts.length)}</SegmentedControl.Item>
						<SegmentedControl.Item value="threads">{t("threadsTab", threads.length)}</SegmentedControl.Item>
					</SegmentedControl.Root>
					{tab === "threads" ? (
						<>
							{!threads.length && <Text className={styles.note}>{t("emptyThreads")}</Text>}
							{threads.map((thread) => {
								const { machine, root, path } = thread.start.anchor;
								const full = appendedPath(root, path)!;
								return (
									<section key={thread.start.comment} className={styles.reviewGroup}>
										<Button
											density="compact"
											hierarchy="tertiary"
											iconEnd={<OpenInNewIcon />}
											title={full}
											disabled={!side}
											onClick={() => {
												afterClose.current = () => side?.open(FilePane, { machine, path: full });
												sheet.close();
											}}
										>
											{path}
										</Button>
										<ThreadCard thread={thread} review={review} apart="elsewhere" />
									</section>
								);
							})}
						</>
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
												disabled={action.pending}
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
											<label key={d.comment} className={styles.draftChoice}>
												<Checkbox.Root
													checked={ids.includes(d.comment)}
													disabled={action.pending}
													onCheckedChange={(on) =>
														select(on ? [...ids, d.comment] : ids.filter((id) => id !== d.comment))
													}
												>
													<Checkbox.Indicator />
												</Checkbox.Root>
												<span className={styles.draftBody}>
													<span className={styles.draftLocation}>
														{d.anchor.side === "old" ? `${t("oldSide")} · ` : ""}
														{lines(d.anchor.line, d.anchor.endLine)}
													</span>
													{d.body}
												</span>
											</label>
										))}
									</section>
								);
							})}
							{drafts.length > 0 && (
								<div className={styles.reviewFoot}>
									<TextArea
										aria-label={t("instructions")}
										placeholder={t("instructions")}
										maxLength={1000}
										disabled={action.pending}
										value={note}
										onValueChange={(value) => {
											setNote(value);
											setRequest(uuidv7());
										}}
									/>
									<div className={styles.formActions}>
										<Text className={styles.budget}>
											{input
												? t("inputSize", input.length, MAX_INPUT)
												: selected.length
													? t("batchLimit", MAX_BATCH, MAX_INPUT)
													: t("selectDrafts")}
										</Text>
										<Button hierarchy="tertiary" onClick={sheet.close}>
											{t("cancel")}
										</Button>
										<Button disabled={!input || action.pending} onClick={() => void send()}>
											{t("send", selected.length)}
										</Button>
									</div>
									<ErrorLine text={action.error} />
								</div>
							)}
						</>
					)}
				</div>
			</SheetFrame>
		</>
	);
}
