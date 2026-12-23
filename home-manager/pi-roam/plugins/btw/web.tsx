import { Markdown, imageLinks } from "@earendil-works/elanor-markdown/react";
import {
	Composer,
	Message,
	IconButton,
	Button as ActionButton,
	Modal,
	CopyButton,
} from "@earendil-works/elanor-react";
import { defineFacet, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	useHeld,
	useAction,
	ForumIcon,
	CloseIcon,
	AddIcon,
	ArrowDownwardIcon,
	LockIcon,
	HistoryIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useRef, useState, useEffect, useLayoutEffect } from "react";

import { btw } from "./plugin.ts";
import { Side } from "./contract.ts";
import { command } from "./core.ts";
import styles from "./btw.module.css";

export default defineFacet((_host, self) => {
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
type Thread = { thread: string; label: string; initial: string };
function Button(place: Place) {
	const main = useMainConversation(place.session),
		actions = Composer.useActions(),
		button = useRef<HTMLButtonElement>(null),
		dialog = useRef<HTMLDivElement>(null);
	const [threads, set] = useState<Thread[]>([]),
		[current, choose] = useState(""),
		[visible, display] = useState(false);
	// Mobile keyboards can cover a fixed modal without changing the layout viewport.
	const viewportRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const viewport = window.visualViewport,
			node = viewportRef.current;
		if (!visible || !viewport || !node) return;
		const resize = () => {
			if (viewport.scale !== 1) {
				node.style.removeProperty("--btw-top");
				node.style.removeProperty("--btw-height");
				return;
			}
			node.style.setProperty("--btw-top", `${viewport.offsetTop}px`);
			node.style.setProperty("--btw-height", `${viewport.height}px`);
		};
		resize();
		viewport.addEventListener("resize", resize);
		viewport.addEventListener("scroll", resize);
		return () => {
			viewport.removeEventListener("resize", resize);
			viewport.removeEventListener("scroll", resize);
		};
	}, [visible]);
	const here = main.kind === "ready" && main.main === place.conversation;
	function start(initial = "") {
		const thread = crypto.getRandomValues(new Uint32Array(4)).join("-");
		set((old) => [...old, { thread, label: "新しい質問", initial }]);
		choose(thread);
	}
	function show(initial?: string) {
		if (initial !== undefined || !current) start(initial);
		display(true);
	}
	useEffect(() => {
		const panel = button.current?.closest<HTMLElement>("[data-composer]");
		if (!panel || !here) return;
		function take(e: Event) {
			if (
				e instanceof KeyboardEvent &&
				(e.isComposing || e.keyCode === 229 || e.key !== "Enter" || e.shiftKey)
			)
				return;
			if (
				e instanceof MouseEvent &&
				!(
					e.target instanceof Element &&
					e.target.closest("[data-composer-send]")
				)
			)
				return;
			if (e instanceof InputEvent && e.isComposing) return;
			if (visible) return;
			const value = actions.getValue(),
				question = command(value);
			if (question === undefined || (e.type === "input" && value[0] === "/btw"))
				return;
			e.preventDefault();
			e.stopPropagation();
			actions.insert("", { at: { start: 0, end: String(value[0]).length } });
			show(question);
		}
		const changed = (e: Event) => {
			if (!(e instanceof InputEvent && e.isComposing))
				queueMicrotask(() => take(e));
		};
		panel.addEventListener("keydown", take, true);
		panel.addEventListener("click", take, true);
		panel.addEventListener("input", changed);
		return () => {
			panel.removeEventListener("keydown", take, true);
			panel.removeEventListener("click", take, true);
			panel.removeEventListener("input", changed);
		};
	}, [actions, here, current, visible]);
	useLayoutEffect(() => {
		if (!here || !visible) return;
		const d = dialog.current;
		if (!d) return;
		d.querySelector<HTMLElement>(
			"[data-btw-thread]:not([hidden]) [data-btw-input]",
		)?.focus();
	}, [visible, current, here]);
	if (!here) return null;
	return (
		<Modal.Root open={visible} onOpenChange={display}>
			<IconButton
				ref={button}
				aria-label="ちょっと質問"
				title="ちょっと質問 (/btw)"
				hierarchy="tertiary"
				onClick={() => show()}
			>
				<ForumIcon />
			</IconButton>
			<Modal.Portal
				keepMounted
				style={visible ? undefined : { display: "none" }}
			>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport ref={viewportRef} className={styles.viewport}>
					<Modal.Popup
						className={styles.box}
						ref={dialog}
						data-btw=""
						initialFocus={() =>
							dialog.current?.querySelector<HTMLElement>(
								"[data-btw-thread]:not([hidden]) [data-btw-input]",
							) ?? false
						}
						finalFocus={button}
						onKeyDown={(e) => {
							e.stopPropagation();
							if (
								e.key === "Escape" &&
								!e.nativeEvent.isComposing &&
								e.nativeEvent.keyCode !== 229
							) {
								e.preventDefault();
								display(false);
							}
						}}
						onMouseDown={(e) => e.stopPropagation()}
					>
						<header className={styles.bar}>
							<Modal.Title className={styles.title}>ちょっと質問</Modal.Title>
							{threads.length > 1 && (
								<label className={styles.history} title="質問履歴">
									<HistoryIcon />
									<select
										aria-label="質問履歴"
										value={current}
										onChange={(e) => choose(e.target.value)}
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
							<Modal.Close
								render={<IconButton aria-label="閉じる" hierarchy="tertiary" />}
							>
								<CloseIcon />
							</Modal.Close>
						</header>
						{threads.map((t) => (
							<Chat
								key={t.thread}
								{...place}
								{...t}
								active={t.thread === current && visible}
								labelChanged={(label) =>
									set((old) =>
										old.map((x) =>
											x.thread === t.thread ? { ...x, label } : x,
										),
									)
								}
							/>
						))}
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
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
	initial,
	labelChanged,
}: Place & Thread & { active: boolean; labelChanged: (s: string) => void }) {
	const hold = useHeld(Side, { session, conversation, thread }, ["partial"]);
	const ready = hold.kind === "ready" ? hold.held : undefined,
		send = ready?.can.send;
	const { run, overlap, pending } = useAction(ready);
	const [history, set] = useState<Pair[]>([]),
		[draft, edit] = useState(initial),
		[waiting, wait] = useState(""),
		[error, fail] = useState(""),
		[follow, stick] = useState(true);
	const log = useRef<HTMLDivElement>(null),
		field = useRef<HTMLDivElement>(null),
		partial = ready?.data.partial;
	function bottom() {
		if (log.current) log.current.scrollTop = log.current.scrollHeight;
		stick(true);
	}
	useLayoutEffect(() => {
		if (active && follow) bottom();
	}, [history, waiting, partial, active, follow, error]);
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
