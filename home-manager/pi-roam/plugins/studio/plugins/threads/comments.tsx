// Session ticks control review actions. Only the original author can retry delivery.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, FileCard, IconButton, Text, TextArea } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ConfirmPopover,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	PersonIcon,
	type PlainAccess,
	ReplyIcon,
	SmartToyIcon,
	UndoIcon,
	useAction,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, memo, use, type ReactNode, useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { Thread } from "./anchors.ts";
import { COMMENT_MAX, type Comment, type CommentId, type Vcs } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

/** The review's methods as a page calls them. */
export type Review = PlainAccess<typeof Vcs>;
export type ReviewAccess = { send: boolean; configure: boolean };

export function useReviewAccess(session: SessionId): ReviewAccess {
	const agent = useSessionAgent(session, []);
	const send = agent.kind === "ready" && !!agent.held.can.send;
	const configure = agent.kind === "ready" && !!agent.held.can.configure;
	return useMemo(() => ({ send, configure }), [send, configure]);
}

/**
 * Where a thread shows apart from its lines: `outdated`, its file is in the diff but its lines are not any more;
 * `elsewhere`, its file is not in the range shown.
 */
export type Apart = "outdated" | "elsewhere";

export const ThreadCard = memo(function ThreadCard({
	thread,
	can,
	review,
	apart,
}: {
	readonly thread: Thread;
	readonly can: ReviewAccess;
	readonly review: Review;
	readonly apart?: Apart;
}) {
	const { t } = useMessages(messages);
	const linesText = useLinesText();
	const action = useAction(review);
	const [replying, setReplying] = useState(false);
	const [editing, setEditing] = useState(false);
	const { start, replies } = thread;
	const resolved = start.state === "resolved";
	const author = useAuthor(start);
	const editable = can.configure;
	const where = start.anchor.region
		? t("page", start.anchor.region.page)
		: linesText(start.anchor.line, start.anchor.endLine);
	const state =
		start.state === "draft"
			? t("unconfirmed")
			: resolved ? t("resolved") : apart === "outdated" ? t("outdated") : undefined;
	return (
		<FileCard.Root
			className={styles.thread}
			data-author={start.author.kind}
			data-resolved={resolved || undefined}
			data-state={start.state}
			data-vcs-thread={start.comment}
			defaultExpanded={!resolved}
		>
			<FileCard.Icon>{start.author.kind === "agent" ? <SmartToyIcon /> : <PersonIcon />}</FileCard.Icon>
			<FileCard.Title>{author}</FileCard.Title>
			<FileCard.Description>
				{apart === "elsewhere" ? `${start.anchor.path} · ${where}` : where} · <TimeAgo at={start.at} />
				{state === undefined ? null : ` · ${state}`}
			</FileCard.Description>
			<FileCard.Actions>
				<IconButton
					aria-label={t("reply")}
					data-vcs-reply=""
					disabled={!can.send || start.state === "draft"}
					density="default"
					hierarchy="tertiary"
					onClick={() => setReplying(true)}
				>
					<ReplyIcon />
				</IconButton>
				{!can.configure || start.state === "draft" ? null : (
					<IconButton
						aria-label={resolved ? t("reopen") : t("resolve")}
						data-vcs-resolve={resolved ? "reopen" : "resolve"}
						density="default"
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={() =>
							void action.run((ctx) => review.resolve({ comment: start.comment, resolved: !resolved }, ctx))
						}
					>
						{resolved ? <UndoIcon /> : <CheckIcon />}
					</IconButton>
				)}
			</FileCard.Actions>
			<FileCard.Media showLessLabel={t("showLess")} showMoreLabel={t("showMore")}>
				<div className={styles.threadBody}>
					{apart !== undefined && start.anchor.quote.length > 0 ? (
						<pre className={styles.quote}>{dedented(start.anchor.quote)}</pre>
					) : null}
					{can.send && !editing && start.state === "draft" && <Retry review={review} comment={start} />}
					<CommentText comment={start} editing={editable && editing} onDone={() => setEditing(false)} review={review} />
					{editable && !editing && (
						<div className={styles.commentTools}>
							<CommentActions comment={start} onEdit={() => setEditing(true)} review={review} />
						</div>
					)}
					{replies.map((reply) => (
						<Reply can={can} comment={reply} key={reply.comment} review={review} />
					))}
					{can.send && replying ? (
						<CommentForm
							label={t("replyLabel")}
							review={review}
							onClose={() => setReplying(false)}
							onSave={(body, ctx) => review.reply({ comment: start.comment, body }, ctx)}
						/>
					) : null}
					<ErrorLine text={action.error} />
				</div>
			</FileCard.Media>
		</FileCard.Root>
	);
});

/** Who wrote `comment` as the reader reads it ("You", their name, the agent), for display only. */
function useAuthor(comment: Comment): string {
	const { t } = useMessages(messages);
	const me = useMe();
	const { author } = comment;
	const mine = me?.kind === "person" && author.kind === "person" && author.person === me.person;
	return author.kind === "agent" ? t("agent") : mine ? t("you") : comment.authorName;
}

function CommentActions({
	comment,
	review,
	onEdit,
}: {
	readonly comment: Comment;
	readonly review: Review;
	readonly onEdit: () => void;
}) {
	const { t } = useMessages(messages);
	const reply = !!comment.parent;
	return (
		<>
			<IconButton aria-label={t("edit")} data-vcs-edit="" density="default" hierarchy="tertiary" onClick={onEdit}>
				<EditIcon />
			</IconButton>
			<ConfirmPopover
				trigger={
					<IconButton aria-label={t("remove")} data-vcs-remove="" density="default" hierarchy="tertiary">
						<DeleteIcon />
					</IconButton>
				}
				title={reply ? t("removeReplyTitle") : t("removeThreadTitle")}
				text={reply ? t("removeReplyText") : t("removeThreadText")}
				act={t("remove")}
				onConfirm={async (ctx) => {
					await review.remove({ comment: comment.comment }, ctx);
				}}
			/>
		</>
	);
}

function Retry({ review, comment }: { review: Review; comment: Comment }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const action = useAction(review);
	if (me?.kind !== "person" || comment.author.kind !== "person" || comment.author.person !== me.person) return null;
	return (
		<>
			<Button
				density="compact"
				disabled={action.pending}
				data-threads-retry={comment.comment}
				onClick={() => void action.run((ctx) => review.retrySend({ comment: comment.comment, body: comment.body }, ctx))}
			>
				{t("retrySend")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

/** What a comment says, as Markdown, or the form that edits it. */
function CommentText({
	comment,
	review,
	editing,
	onDone,
}: {
	readonly comment: Comment;
	readonly review: Review;
	readonly editing: boolean;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	if (editing)
		return (
			<CommentForm
				initial={comment.body}
				label={t("commentLabel")}
				review={review}
				onClose={onDone}
				onSave={(body, ctx) => review.edit({ comment: comment.comment, body }, ctx)}
			/>
		);
	return (
		<div className={styles.commentBody} data-vcs-comment={comment.comment}>
			<Markdown text={comment.body} />
		</div>
	);
}

const Reply = memo(function Reply({ comment, review, can }: { comment: Comment; review: Review; can: ReviewAccess }) {
	const editable = can.configure;
	const { t } = useMessages(messages);
	const author = useAuthor(comment);
	const [editing, setEditing] = useState(false);
	return (
		<article className={styles.reply} data-author={comment.author.kind} data-state={comment.state}>
			<header className={styles.replyHead}>
				<span aria-hidden="true" className={styles.replyIcon}>
					{comment.author.kind === "agent" ? <SmartToyIcon /> : <PersonIcon />}
				</span>
				<Text className={styles.replyAuthor}>{author}</Text>
				<Text className={styles.replyMeta}>
					<TimeAgo at={comment.at} />
					{comment.state === "draft" ? ` · ${t("unconfirmed")}` : null}
				</Text>
				{editable && !editing ? (
					<span className={styles.commentTools}>
						<CommentActions comment={comment} onEdit={() => setEditing(true)} review={review} />
					</span>
				) : null}
			</header>
			{can.send && !editing && comment.state === "draft" && <Retry review={review} comment={comment} />}
			<CommentText comment={comment} editing={editable && editing} onDone={() => setEditing(false)} review={review} />
		</article>
	);
});

/** `lines` as one text, the indent they share taken off: a quote reads as the code it is from, at its left edge. */
export function dedented(lines: readonly string[]): string {
	const indents = lines.filter((line) => line.trim() !== "").map((line) => /^[\t ]*/.exec(line)![0]);
	let shared = indents[0] ?? "";
	for (const indent of indents) {
		let common = 0;
		while (common < shared.length && shared[common] === indent[common]) common++;
		shared = shared.slice(0, common);
	}
	return lines.map((line) => (line.startsWith(shared) ? line.slice(shared.length) : line.trimStart())).join("\n");
}

/** How lines are named: "line 12" or "lines 12–14". */
export function useLinesText(): (line: number, endLine: number) => string {
	const { t } = useMessages(messages);
	return useCallback((line, endLine) => (endLine > line ? t("lineSpan", line, endLine) : t("lineOne", line)), [t]);
}

// Each surface tracks its own forms: a file editor must not trap the person in the review sheet.
export const EditorScope = createContext<(() => () => void) | undefined>(undefined);
export function useEditors() {
	const [editors, setEditors] = useState(0);
	const register = useCallback(() => {
		setEditors((n) => n + 1);
		return () => setEditors((n) => n - 1);
	}, []);
	return { register, blocked: editors > 0 };
}

export function CommentForm({
	label,
	initial = "",
	heading,
	options,
	review,
	onSave,
	onClose,
}: {
	readonly label: string;
	readonly initial?: string;
	readonly heading?: string;
	readonly options?: (locked: boolean) => ReactNode;
	readonly review: Review;
	readonly onSave: ((body: string, ctx: Context) => Promise<{ comment: CommentId; pending?: boolean } | null>) | undefined;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(initial);
	const [pending, setPending] = useState<CommentId>();
	const register = use(EditorScope);
	useLayoutEffect(() => register?.(), [register]);
	const body = text.trim();
	const action = useAction(review);
	const locked = action.pending || !!pending;
	const cancel = () => {
		if (!action.pending) onClose();
	};
	const save = async () => {
		if (!onSave || action.pending || !body || body.length > COMMENT_MAX) return;
		const done = await action.run((ctx) =>
			pending ? review.retrySend({ comment: pending, body }, ctx) : onSave(body, ctx),
		);
		if (done.kind !== "done") return;
		if (done.value?.pending) setPending(done.value.comment);
		else onClose();
	};
	return (
		<div className={styles.form} data-vcs-comment-form="">
			{heading === undefined ? null : <Text className={styles.formHeading}>{heading}</Text>}
			{!initial && <Text className={styles.note}>{t("sharedComments")}</Text>}
			{options?.(locked)}
			<TextArea
				disabled={locked}
				onKeyDown={(e) => {
					if (e.key === "Escape") cancel();
					if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && body && !action.pending) void save();
				}}
				aria-label={label}
				autoFocus
				data-vcs-comment-text=""
				maxLength={COMMENT_MAX}
				onValueChange={(value: string) => setText(value)}
				placeholder={label}
				value={text}
			/>
			<div className={styles.formActions}>
				<Button
					data-vcs-cancel=""
					className={styles.cancel}
					disabled={action.pending}
					density="compact"
					hierarchy="tertiary"
					onClick={cancel}
				>
					{t("cancel")}
				</Button>
				<Button
					data-vcs-comment-save=""
					hierarchy="primary"
					density="compact"
					disabled={!onSave || action.pending || !body || body.length > COMMENT_MAX}
					onClick={() => void save()}
				>
					{pending ? t("retrySend") : initial ? t("save") : t("sendNow")}
				</Button>
			</div>
			{pending && <Text role="alert">{t("unconfirmed")}</Text>}
			{action.pending && <Text role="status">{t("working")}</Text>}
			<ErrorLine text={action.error} />
		</div>
	);
}
