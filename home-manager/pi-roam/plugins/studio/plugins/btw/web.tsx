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
	useMessages,
	usePageSlot,
	useNarrowViewport,
	useHeld,
	useAction,
	type Access,
	Menu,
	ErrorLine,
	CheckIcon,
	ChatBubbleIcon,
	ConfirmSheet,
	DeleteIcon,
	AddIcon,
	ArrowDownwardIcon,
	LockIcon,
	HistoryIcon,
	PluginTexts,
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

import { messages, taskMessage, pluginTexts } from "./messages.ts";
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
export default defineFacet((_host, self) => {
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: pane,
			title: messages.message("title"),
			icon: ChatBubbleIcon,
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
	const { t } = useMessages(messages);
	const phone = useNarrowViewport();
	const main = useMainConversation(place.session);
	const side = useSessionSide();
	const [, requestFocus] = usePageSlot(focusRequest, side?.area);
	if (!side || main.kind !== "ready" || main.main !== place.conversation)
		return null;
	return (
		<IconButton
			className={phone ? styles.phoneLaunch : undefined}
			aria-label={t("ask")}
			title={t("ask")}
			hierarchy="tertiary"
			onClick={() => {
				side.open(pane);
				requestFocus(true);
			}}
		>
			<ChatBubbleIcon />
		</IconButton>
	);
}
function View({ session, conversation }: Place) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const feed = useHeld(AgentConversation, { session, conversation }, [], { required: true });
	if (main.kind === "failed") return <ErrorLine text={main.error} />;
	if (feed.kind === "failed") return <ErrorLine text={feed.error} />;
	if (main.kind === "loading" || feed.kind === "loading") return <p>{t("connecting")}</p>;
	if (
		main.kind !== "ready" ||
		main.main !== conversation ||
		feed.kind !== "ready" ||
		!feed.held.can.send
	)
		return <p>{t("permission")}</p>;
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
	const { t } = useMessages(messages);
	const [, requestFocus] = usePageSlot(focusRequest, useSessionSide()?.area);
	const hold = useHeld(History, place, ["threads", "loaded", "partial"]);
	const ready = hold.kind === "ready" ? hold.held : undefined,
		send = ready?.can.send;
	const [sending, setSending] = useState<Set<string>>(() => new Set());
	const [selected, select] = useState<string>(),
		[deleting, remove] = useState<string>();
	const [drafts, setDrafts] = useState<string[]>([]);
	const [blank, resetBlank] = useState("draft");
	const [nonempty, mark] = useState<Set<string>>(() => new Set());
	const rows = ready?.data.threads;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return <p>{t("connecting")}</p>;
	if (hold.kind === "unavailable") return <p>{hold.why ?? t("unavailable")}</p>;
	if (!send) return <p>{t("unavailable")}</p>;
	if (!ready?.data.loaded || !rows) return <p>{t("connecting")}</p>;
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
	function draftSending(id: string, pending: boolean) {
		setSending((old) => {
			const next = new Set(old);
			if (pending) next.add(id);
			else next.delete(id);
			return next;
		});
		// Pin the implicit selection before the worker publishes a new row.
		if (pending) select(id);
	}
	const labels = options.map((item, i) => {
		const text = item.history[0]?.question || item.waiting || t("newQuestion");
		return t("historyEntry", i + 1, Array.from(text.slice(0, 52)).slice(0, 26).join(""));
	});
	const current = labels[options.findIndex((item) => item.thread === thread)]!;
	return (
		<div data-btw="" className={styles.box}>
			<header className={styles.bar}>
				{(rows.length > 0 || drafts.length > 1) && (
					<Menu.Root>
						<Menu.Trigger render={
							<ActionButton
								className={styles.history}
								aria-label={t("history", current)}
								title={t("history", current)}
								data-btw-history=""
								hierarchy="tertiary"
								density="compact"
								iconStart={<HistoryIcon />}
							/>
						}>
							<span className={styles.historyLabel}>{current}</span>
						</Menu.Trigger>
						<Menu.Portal>
							<Menu.Positioner align="start">
								<Menu.Popup className={styles.historyMenu}>
									{options.map((item, i) => (
										<Menu.Item
											key={item.thread}
											data-btw-option={i}
											aria-current={thread === item.thread}
											icon={thread === item.thread ? <CheckIcon /> : undefined}
											onClick={() => choose(item.thread)}
										>
											<span className={styles.optionLabel}>{labels[i]}</span>
										</Menu.Item>
									))}
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				)}
				<ActionButton
					aria-label={t("newQuestion")}
					hierarchy="tertiary"
					density="compact"
					iconStart={<AddIcon />}
					disabled={!reusable && drafts.length >= 32}
					onClick={start}
				>
					<span className={styles.newLabel}>{t("newQuestion")}</span>
				</ActionButton>
				{localThread ? (
					(options.length > 1 || nonempty.has(thread)) && (
						<IconButton
							hierarchy="tertiary"
							disabled={sending.has(thread)}
							aria-label={t("discardDraft")}
							title={t("discardDraft")}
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
						aria-label={t("deleteQuestion")}
						title={t("deleteQuestion")}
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
							? t("confirmDiscard")
							: t("confirmDelete")
					}
					text={
						deleting.startsWith("draft")
							? t("discardText")
							: t("deleteText")
					}
					act={deleting.startsWith("draft") ? t("discard") : t("delete")}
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
						send={send}
						onSending={(pending) => draftSending(id, pending)}
						onStored={(stored) => {
							discard(id);
							// A delayed reply must not switch away from another thread.
							select((current) => (current === id ? stored : current));
						}}
					/>
				);
			})}
		</div>
	);
}
function Question({ text }: { text: string }) {
	const { t } = useMessages(messages);
	return (
		<Message.Root align="end" aria-label={t("you")}>
			<Message.Bubble>
				<Message.Text showMoreLabel={t("showMore")} showLessLabel={t("showLess")}>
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
	send,
	onSending,
	onStored,
	active,
}: {
	onDraft: ((filled: boolean) => void) | undefined;
	active: boolean;
	row: Thread;
	partial: string | undefined;
	send: Access<typeof History, "send">;
	onSending: (pending: boolean) => void;
	onStored: (thread: string) => void;
}) {
	const { t } = useMessages(messages);
	const { history, waiting, thread, task } = row;
	const start = useAction(send);
	const stop = useAction(send);
	const local = !!onDraft;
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
		if (start.pending || !text.trim()) return;
		const question = text.trim();
		if (question.length > 16000) {
			fail(t("tooLong"));
			return;
		}
		fail("");
		stick(true);
		field.current?.focus();
		edit("");
		if (local) onSending(true);
		const result = await start.run((ctx) =>
			send.start(
				{ thread: local ? "" : thread, turn: history.length, question },
				ctx,
			),
		);
		if (local) onSending(false);
		if (result.kind === "done") {
			if (local) {
				// The stored row replaces this editor. Only carry its focus forward.
				if (field.current?.contains(document.activeElement)) requestFocus(true);
				onStored(result.value.thread);
			}
		} else {
			fail(result.kind === "failed" ? result.error : t("sending"));
			edit((x) => (x ? question + "\n" + x : question));
		}
	}
	return (
		<section data-btw-thread="" className={styles.thread} hidden={!active}>
			<div className={styles.viewportLog}>
				<div
					data-btw-log=""
					data-selectable={active ? "" : undefined}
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
							<ChatBubbleIcon />
							<span>{t("empty")}</span>
						</div>
					)}
					{history.map((row, i) => (
						<div key={i} className={styles.turn}>
							<Question text={row.question} />
							<Markdown components={imageLinks} text={row.answer} breaks />
							<div className={styles.stats}>
								<CopyButton
									aria-label={t("copy")}
									copiedLabel={t("copied")}
									errorLabel={t("copyFailed")}
									value={row.answer}
								/>
								{[
									row.reads ? t("reads", row.reads) : "",
									row.input
										? t("cache", Math.round((row.cached / row.input) * 100))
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
								text={row.error ? t.render(taskMessage(row.error)) : partial || t("answering")}
								writing={!!row.task}
								breaks
							/>
						</div>
					)}
					{error && <ErrorLine text={error} />}
				</div>
				{!follow && (
					<IconButton
						aria-label={t("latest")}
						title={t("latest")}
						hierarchy="secondary"
						className={styles.bottom}
						onClick={bottom}
					>
						<ArrowDownwardIcon />
					</IconButton>
				)}
			</div>
			<Composer.Root
				readOnly={local && start.pending}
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
							aria-label={t("ask")}
							maxRows={6}
							placeholder={history.length ? t("followUp") : t("placeholder")}
						/>
						<Composer.Controls>
							<div className={styles.note}>
								<LockIcon />
								{t("note")}
							</div>
							{row.task ? (
								<Composer.Stop
									aria-label={t("stop")}
									semantic="information"
									disabled={stop.pending}
									onClick={async () => {
										fail("");
										const result = await stop.run((ctx) =>
											send.stop({ thread, task }, ctx),
										);
										if (result.kind === "failed") fail(result.error);
									}}
								/>
							) : (
								<Composer.Submit
									aria-label={t("send")}
									disabled={!draft.trim() || start.pending}
								/>
							)}
						</Composer.Controls>
					</Composer.InputGroup>
				</Composer.Panel>
			</Composer.Root>
		</section>
	);
}
