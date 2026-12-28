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
import { Side } from "./contract.ts";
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
type Thread = { thread: string; label: string };
function newThread(): Thread {
	return {
		thread: crypto.getRandomValues(new Uint32Array(4)).join("-"),
		label: "新しい質問",
	};
}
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
function Threads(place: Place) {
	const [, requestFocus] = usePageSlot(focusRequest, useSessionSide()?.area);
	const [threads, set] = useState(() => [newThread()]);
	const [current, choose] = useState(threads[0]!.thread);
	function start() {
		const next = newThread();
		set((old) => [...old, next]);
		choose(next.thread);
		requestFocus(true);
	}
	return (
		<div data-btw="" className={styles.box}>
			<header className={styles.bar}>
				{threads.length > 1 && (
					<label className={styles.history} title="質問履歴">
						<HistoryIcon />
						<select
							aria-label="質問履歴"
							value={current}
							onChange={(e) => {
								choose(e.target.value);
								requestFocus(true);
							}}
						>
							{threads.map((t, i) => (
								<option key={t.thread} value={t.thread}>
									{i + 1} · {t.label}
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
					onClick={() => start()}
				>
					<span className={styles.newLabel}>新しい質問</span>
				</ActionButton>
			</header>
			{threads.map((t) => (
				<Chat
					key={t.thread}
					{...place}
					{...t}
					active={t.thread === current}
					labelChanged={(label) =>
						set((old) =>
							old.map((x) => (x.thread === t.thread ? { ...x, label } : x)),
						)
					}
				/>
			))}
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
type Pair = { question: string; answer: string; stats: string };
function Chat({
	session,
	conversation,
	thread,
	active,
	labelChanged,
}: Place & Thread & { active: boolean; labelChanged: (s: string) => void }) {
	const hold = useHeld(Side, { session, conversation, thread }, ["partial"]);
	const ready = hold.kind === "ready" ? hold.held : undefined,
		send = ready?.can.send;
	const { run, overlap, pending } = useAction(ready);
	const [history, set] = useState<Pair[]>([]),
		[draft, edit] = useState(""),
		[waiting, wait] = useState(""),
		[error, fail] = useState(""),
		[follow, stick] = useState(true);
	const log = useRef<HTMLDivElement>(null),
		field = useRef<HTMLDivElement>(null),
		partial = ready?.data.partial;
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
		if (!send || pending || !text.trim()) return;
		const question = text.trim();
		if (question.length > 16000) {
			fail("16,000文字以内で入力してください。");
			return;
		}
		fail("");
		wait(question);
		edit("");
		stick(true);
		field.current?.focus();
		const result = await run((ctx) =>
			send.ask({ question, turn: history.length }, ctx),
		);
		wait("");
		if (result.kind !== "done") {
			edit((x) => (x ? question + "\n" + x : question));
			fail(result.kind === "failed" ? result.error : "回答中です");
			return;
		}
		if (!history.length) labelChanged(question.slice(0, 26));
		const { answer, cached, input, reads } = result.value;
		set((prev) => [
			...prev,
			{
				question,
				answer,
				stats: [
					reads ? `読み取り ${reads} 回` : "",
					input ? `キャッシュ ${Math.round((cached / input) * 100)}%` : "",
				]
					.filter(Boolean)
					.join(" · "),
			},
		]);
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
								{row.stats}
							</div>
						</div>
					))}
					{waiting && (
						<div className={styles.turn}>
							<Question text={waiting} />
							<Markdown
								components={imageLinks}
								text={partial || "回答中…"}
								writing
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
				onValueChange={(v) => edit(v.join(""))}
				onSubmit={(v) => {
					if (!waiting) void ask(v.join(""));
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
								{send
									? "読み取り専用 · メインには追加されません"
									: hold.kind === "loading"
										? "接続中…"
										: "質問を利用できません"}
							</div>
							{waiting ? (
								<Composer.Stop
									aria-label="回答を停止"
									semantic="information"
									onClick={() => send && void overlap((ctx) => send.stop(ctx))}
								/>
							) : (
								<Composer.Submit
									aria-label="送信"
									disabled={!send || !draft.trim() || pending}
								/>
							)}
						</Composer.Controls>
					</Composer.InputGroup>
				</Composer.Panel>
			</Composer.Root>
		</section>
	);
}
