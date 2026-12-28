import { Markdown, imageLinks } from "@earendil-works/elanor-markdown/react";
import {
	Composer,
	Message,
	IconButton,
	Button as ActionButton,
	CopyButton,
} from "@earendil-works/elanor-react";
import {
	defineFacet,
	Translations,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	plugin,
	usePageSlot,
	useNarrowViewport,
	useHeld,
	useAction,
	ForumIcon,
	ConfirmSheet,
	DeleteIcon,
	AddIcon,
	ArrowDownwardIcon,
	LockIcon,
	HistoryIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	SessionParts,
	sidePart,
	useSessionSide,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useRef, useState, useEffect, useLayoutEffect } from "react";

import { btw } from "./plugin.ts";
import { History, type Thread } from "./contract.ts";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import styles from "./btw.module.css";

const web = plugin("uesyn.btw");
const pane = web.sidePart<undefined>("pane");
// A launch may precede mounting the pane. Keep only the request, not a DOM
// reference, and never persist it with the layout.
const focusRequest = web.pageSlot<boolean>("focus-request", { initial: false });
const messages = btw.messages({
	en: { title: "Btw" },
	ja: { title: "ちょっと質問" },
});
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: pane,
			title: messages.message("title"),
			icon: ForumIcon,
			component: View,
			keepMounted: true,
		}),
	]);
	composerPart(self, {
		slot: "footer",
		part: btw.id("launch"),
		component: Launch,
	});
});
function Launch({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	return session && conversation ? (
		<Button
			key={session + conversation}
			session={session}
			conversation={conversation}
		/>
	) : null;
}
type Place = { session: SessionId; conversation: ConversationKey };
function Button(place: Place) {
	const phone = useNarrowViewport();
	const main = useMainConversation(place.session);
	const side = useSessionSide();
	const [, requestFocus] = usePageSlot(focusRequest, side?.area);
	if (!side || main.kind !== "ready" || main.main !== place.conversation)
		return null;
	return (
		<IconButton
			className={phone ? styles.phoneLaunch : undefined}
			aria-label="ちょっと質問"
			title="ちょっと質問"
			hierarchy="tertiary"
			onClick={() => {
				side.open(pane);
				requestFocus(true);
			}}
		>
			<ForumIcon />
		</IconButton>
	);
}
function View({ session, conversation }: Place) {
	const main = useMainConversation(session);
	const feed = useHeld(AgentConversation, { session, conversation }, []);
	if (main.kind === "loading" || feed.kind === "loading") return null;
	if (
		main.kind !== "ready" ||
		main.main !== conversation ||
		feed.kind !== "ready" ||
		!feed.held.can.send
	)
		return <p>メインの会話への送信権限が必要です。</p>;
	return (
		<Threads
			key={session + conversation}
			session={session}
			conversation={conversation}
		/>
	);
}
const empty: Thread = {
	thread: "",
	history: [],
	waiting: "",
	error: "",
	task: 0,
};
function Threads(place: Place) {
	const [, requestFocus] = usePageSlot(focusRequest, useSessionSide()?.area);
	const hold = useHeld(History, place, ["threads", "loaded", "partial"]);
	const ready = hold.kind === "ready" ? hold.held : undefined,
		send = ready?.can.send;
	const { run, overlap, pending } = useAction(ready);
	const [selected, select] = useState<string>(),
		[deleting, remove] = useState<string>();
	const [drafts, setDrafts] = useState<string[]>([]);
	const [blank, resetBlank] = useState("draft");
	const [nonempty, mark] = useState<Set<string>>(() => new Set());
	const rows = ready?.data.threads;
	if (!send || !ready?.data.loaded || !rows)
		return (
			<p>
				{hold.kind === "loading" || send ? "接続中…" : "質問を利用できません"}
			</p>
		);
	// Keep unsent drafts local. Only the worker can issue a stored thread ID.
	const options = [...rows, ...drafts.map((thread) => ({ ...empty, thread }))];
	if (!options.length || (nonempty.has(blank) && !drafts.includes(blank)))
		options.push({ ...empty, thread: blank });
	const thread =
		options.find((t) => t.thread === selected)?.thread ??
		options.at(-1)!.thread;
	function choose(id: string) {
		select(id);
		requestFocus(true);
	}
	const localThread = thread.startsWith("draft");
	const reusable = options.find(
		(t) => t.thread.startsWith("draft") && !nonempty.has(t.thread),
	);
	function discard(id: string) {
		if (id === blank) resetBlank("draft-" + crypto.randomUUID());
		mark((old) => {
			const next = new Set(old);
			next.delete(id);
			return next;
		});
		setDrafts((old) => old.filter((item) => item !== id));
	}
	function start() {
		if (reusable) return choose(reusable.thread);
		const next = "draft-" + crypto.randomUUID();
		setDrafts([
			...options
				.filter((t) => t.thread.startsWith("draft"))
				.map((t) => t.thread),
			next,
		]);
		choose(next);
	}
	return (
		<div data-btw="" className={styles.box}>
			<header className={styles.bar}>
				{(rows.length > 0 || drafts.length > 1) && (
					<label className={styles.history} title="質問履歴">
						<HistoryIcon />
						<select
							aria-label="質問履歴"
							value={thread}
							onChange={(e) => choose(e.target.value)}
						>
							{options.map((t, i) => (
								<option key={t.thread} value={t.thread}>
									{i + 1} ·{" "}
									{(t.history[0]?.question || t.waiting || "新しい質問").slice(
										0,
										26,
									)}
								</option>
							))}
						</select>
					</label>
				)}
				<ActionButton
					aria-label="新しい質問"
					hierarchy="tertiary"
					density="compact"
					iconStart={<AddIcon />}
					disabled={pending || (!reusable && drafts.length >= 32)}
					onClick={start}
				>
					<span className={styles.newLabel}>新しい質問</span>
				</ActionButton>
				{localThread ? (
					(options.length > 1 || nonempty.has(thread)) && (
						<IconButton
							hierarchy="tertiary"
							disabled={pending}
							aria-label="下書きを破棄"
							title="下書きを破棄"
							onClick={() => {
								if (nonempty.has(thread)) remove(thread);
								else discard(thread);
							}}
						>
							<DeleteIcon />
						</IconButton>
					)
				) : (
					<IconButton
						hierarchy="tertiary"
						aria-label="質問を削除"
						title="質問を削除"
						onClick={() => remove(thread)}
					>
						<DeleteIcon />
					</IconButton>
				)}
			</header>
			{deleting && (
				<ConfirmSheet
					title={
						deleting.startsWith("draft")
							? "この下書きを破棄しますか？"
							: "この質問を削除しますか？"
					}
					text={
						deleting.startsWith("draft")
							? "入力した内容は元に戻せません。"
							: "回答中の場合は停止し、この質問とすべての回答を履歴から削除します。元に戻せません。"
					}
					act={deleting.startsWith("draft") ? "破棄する" : "削除する"}
					onClose={() => remove(undefined)}
					onConfirm={async (ctx) => {
						if (deleting.startsWith("draft")) discard(deleting);
						else await send.remove({ thread: deleting }, ctx);
					}}
				/>
			)}
			{options.map((row) => {
				const id = row.thread,
					local = id.startsWith("draft");
				return (
					<Chat
						key={id}
						onDraft={
							local
								? (filled) => {
										mark((old) => {
											if (old.has(id) === filled) return old;
											const next = new Set(old);
											if (filled) next.add(id);
											else next.delete(id);
											return next;
										});
									}
								: undefined
						}
						active={id === thread}
						row={row}
						partial={ready.data.partial.find((x) => x.task === row.task)?.text}
						pending={pending}
						stop={() =>
							void overlap((ctx) =>
								send.stop({ thread: id, task: row.task }, ctx),
							)
						}
						submit={async (question) => {
							const result = await run((ctx) =>
								send.start(
									{
										thread: local ? "" : id,
										turn: row.history.length,
										question,
									},
									ctx,
								),
							);
							if (result.kind !== "done")
								return result.kind === "failed" ? result.error : "送信中です";
							if (local) {
								discard(id);
								choose(result.value.thread);
							}
							return "";
						}}
					/>
				);
			})}
		</div>
	);
}
function Question({ text }: { text: string }) {
	return (
		<Message.Root align="end" aria-label="あなた">
			<Message.Bubble>
				<Message.Text showMoreLabel="すべて表示" showLessLabel="折りたたむ">
					{text}
				</Message.Text>
			</Message.Bubble>
		</Message.Root>
	);
}
function Chat({
	onDraft,
	row,
	partial,
	pending,
	submit,
	stop,
	active,
}: {
	onDraft: ((filled: boolean) => void) | undefined;
	active: boolean;
	row: Thread;
	partial: string | undefined;
	pending: boolean;
	submit: (question: string) => Promise<string>;
	stop: () => void;
}) {
	const { history, waiting } = row;
	const [draft, edit] = useState(""),
		[error, fail] = useState(""),
		[follow, stick] = useState(true);
	const log = useRef<HTMLDivElement>(null),
		field = useRef<HTMLDivElement>(null);
	const shown = usePaneShown();
	const [requested, requestFocus] = usePageSlot(
		focusRequest,
		useSessionSide()?.area,
	);
	useEffect(() => {
		if (!requested || !active || !shown) return;
		const frame = requestAnimationFrame(() => {
			field.current?.focus({ preventScroll: true });
			requestFocus(false);
		});
		return () => cancelAnimationFrame(frame);
	}, [requested, requestFocus, active, shown]);
	function bottom() {
		if (log.current) log.current.scrollTop = log.current.scrollHeight;
		stick(true);
	}
	useLayoutEffect(() => {
		if (active && shown && follow) bottom();
	}, [history, waiting, partial, active, shown, follow, error]);
	async function ask(text: string) {
		if (pending || !text.trim()) return;
		const question = text.trim();
		if (question.length > 16000) {
			fail("16,000文字以内で入力してください。");
			return;
		}
		fail("");
		stick(true);
		field.current?.focus();
		edit("");
		const problem = await submit(question);
		if (problem) {
			fail(problem);
			edit((x) => (x ? question + "\n" + x : question));
		}
	}
	return (
		<section data-btw-thread="" className={styles.thread} hidden={!active}>
			<div className={styles.viewportLog}>
				<div
					data-btw-log=""
					className={styles.log}
					ref={log}
					onScroll={(e) => {
						const a = e.currentTarget;
						if (active)
							stick(a.scrollHeight - a.scrollTop - a.clientHeight < 30);
					}}
				>
					{!waiting && !history.length && (
						<div className={styles.empty}>
							<ForumIcon />
							<span>メインの会話について質問できます</span>
						</div>
					)}
					{history.map((row, i) => (
						<div key={i} className={styles.turn}>
							<Question text={row.question} />
							<Markdown components={imageLinks} text={row.answer} breaks />
							<div className={styles.stats}>
								<CopyButton
									aria-label="回答をコピー"
									copiedLabel="コピーしました"
									errorLabel="コピーできませんでした"
									value={row.answer}
								/>
								{[
									row.reads ? `読み取り ${row.reads} 回` : "",
									row.input
										? `キャッシュ ${Math.round((row.cached / row.input) * 100)}%`
										: "",
								]
									.filter(Boolean)
									.join(" · ")}
							</div>
						</div>
					))}
					{waiting && (
						<div className={styles.turn}>
							<Question text={waiting} />
							<Markdown
								components={imageLinks}
								text={row.error || partial || "回答中…"}
								writing={!!row.task}
								breaks
							/>
						</div>
					)}
					{error && <p role="alert">{error}</p>}
				</div>
				{!follow && (
					<IconButton
						aria-label="最新の回答"
						title="最新の回答"
						hierarchy="secondary"
						className={styles.bottom}
						onClick={bottom}
					>
						<ArrowDownwardIcon />
					</IconButton>
				)}
			</div>
			<Composer.Root
				value={draft ? [draft] : []}
				toText={(v) => v.join("")}
				onValueChange={(v) => {
					const text = v.join("");
					edit(text);
					onDraft?.(!!text);
				}}
				onSubmit={(v) => {
					if (!row.task) void ask(v.join(""));
				}}
				submitShortcut={
					window.matchMedia("(pointer: coarse)").matches ? "mod-enter" : "enter"
				}
			>
				<Composer.Panel className={styles.panel}>
					<Composer.InputGroup>
						<Composer.Prompt
							ref={field}
							data-btw-input=""
							aria-label="ちょっと質問"
							maxRows={6}
							placeholder={history.length ? "追加で質問…" : "質問を入力…"}
						/>
						<Composer.Controls>
							<div className={styles.note}>
								<LockIcon />
								読み取り専用 · 質問履歴は保存されます
							</div>
							{row.task ? (
								<Composer.Stop
									aria-label="回答を停止"
									semantic="information"
									onClick={stop}
								/>
							) : (
								<Composer.Submit
									aria-label="送信"
									disabled={!draft.trim() || pending}
								/>
							)}
						</Composer.Controls>
					</Composer.InputGroup>
				</Composer.Panel>
			</Composer.Root>
		</section>
	);
}
