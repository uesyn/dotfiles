import { idOf, parentPath, appendedPath, type SessionId, type FolderPath } from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Text } from "@earendil-works/elanor-react";
import { messages } from "./messages.ts";
import { useMessages, createPortal, codeLanguage, CodeText, useThings, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useLoad } from "../../review-sdk/load.ts";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { Vcs, QUOTE_LINES_MAX } from "./contract.ts";
import { DiffLines, Slot, type Selection } from "../../review-sdk/diff-lines.tsx";
import { sourceLines } from "../../review-sdk/patch.ts";
import { threadsOf, placeThreads } from "./anchors.ts";
import { CommentForm, ThreadCard, useReviewAccess } from "./comments.tsx";
import { Batch } from "./batch.tsx";
import styles from "./vcs.module.css";

// FileViewerProps doesn't carry a session. Bind by the area shared with the
// side entry's commands, never by the last active session in the browser.
type Area = { session: SessionId; conversation: ConversationKey };
const bindings = new Map<string, Area>();
const listeners = new Set<() => void>();
function notify() {
	for (const f of listeners) f();
}
function subscribe(f: () => void) {
	listeners.add(f);
	return () => {
		listeners.delete(f);
	};
}
export function BindArea({ session, conversation }: Area) {
	const key = useSessionSide()?.area;
	useEffect(() => {
		if (!key) return;
		const binding = { session, conversation };
		bindings.set(key, binding);
		notify();
		return () => {
			if (bindings.get(key) === binding) {
				bindings.delete(key);
				notify();
			}
		};
	}, [key, session, conversation]);
	return null;
}
export function Source({ file, line, onStatus }: FileViewerProps) {
	const area = useSessionSide()?.area;
	const scope = useSyncExternalStore(subscribe, () => (area ? bindings.get(area) : undefined));
	const loaded = useLoad(file, (f, ctx) => f.text(ctx));
	const text = loaded.kind === "ready" && !loaded.stale ? loaded.value : undefined;
	const error =
		loaded.kind === "failed"
			? loaded.error
			: loaded.kind === "ready" && !loaded.stale && text === undefined
				? "Open a UTF-8 file up to 1 MiB."
				: undefined;
	useEffect(
		() =>
			onStatus(error ? { kind: "failed", text: error } : text === undefined ? { kind: "loading" } : { kind: "shown" }),
		[onStatus, text, error],
	);
	if (text === undefined) return null;
	const props = { path: file.path, name: file.name, text, line };
	return scope ? <MachineSource key={scope.session} {...scope} {...props} /> : <ReadOnly {...props} />;
}
type Code = { text: string; path: string; name: string; line?: number };
function ReadOnly({ name, text }: Code) {
	return (
		<pre data-selectable="">
			<CodeText code={text} language={codeLanguage(name)} />
		</pre>
	);
}
type FileScope = { session: SessionId; machine: MachineId };
function MachineSource({ session, conversation, ...code }: Code & Area) {
	const location = useConversationLocation(session, conversation);
	const devices = useThings(session, { kind: ThisDevice });
	const local = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine =
		location.kind === "ready" ? (location.chosen?.machine ?? (local ? idOf(Machine, local) : undefined)) : undefined;
	return machine ? <Annotated key={machine} machine={machine} session={session} {...code} /> : <ReadOnly {...code} />;
}
const fields = ["comments"] as const;
function Annotated({ session, machine, ...code }: Code & FileScope) {
	const { t } = useMessages(messages);
	const { path, name, text, line } = code;
	const hold = useHeld(Vcs, { session }, fields);
	const files = useHeld(Files, { workspace: session, machine }, [] as const);
	const can = useReviewAccess(session);
	const [selected, select] = useState<Selection>();
	const selection = can.send ? selected : undefined;

	const [container] = useState(() => document.createElement("div"));
	const parsed = useMemo(() => sourceLines(text), [text]);
	const comments = hold.kind === "ready" ? hold.held.data.comments.rows : undefined;
	const placed = useMemo(() => {
		const here = threadsOf(comments ?? []).filter(
			({ start: { anchor: a } }) =>
				!a.region && a.side === "new" && a.machine === machine && appendedPath(a.root, a.path) === path,
		);
		// Old-side line numbers refer to a different revision, never to this working file.
		return placeThreads(parsed.rows, here);
	}, [parsed, comments, machine, path]);
	if (hold.kind !== "ready" || !comments)
		return (
			<>
				<small>{hold.kind === "failed" ? hold.error : "Threads unavailable"}</small>
				<ReadOnly {...code} />
			</>
		);
	const review = hold.held.plain;
	const underRows = new Set(placed.at.keys());
	if (selection) underRows.add(selection.to - 1);
	const quote = selection ? parsed.new.slice(selection.from - 1, selection.to) : [];
	const tooBig = quote.length > QUOTE_LINES_MAX || quote.some((s) => s.length > 4000);
	return (
		<div className={styles.source} data-source-lines="">
			<div className={styles.bar}>
				{can.send && <Text className={styles.hint}>{t("selectLines")}</Text>}
				<Batch can={can} comments={comments} review={review} />
			</div>

			{placed.outdated.map((thread) => (
				<ThreadCard can={can} key={thread.start.comment} thread={thread} apart="outdated" review={review} />
			))}
			<DiffLines
				limit={QUOTE_LINES_MAX}
				layout="unified"
				parsed={parsed}
				language={codeLanguage(name)}
				mark={line}
				selection={selection}
				onSelect={(s, extend) =>
					can.send && select((prev) =>
						prev && extend ? { side: "new", from: Math.min(prev.from, s.from), to: Math.max(prev.to, s.to) } : s,
					)
				}
				underRows={underRows}
				under={(i) => (
					<>
						{placed.at.get(i)?.map((thread) => (
							<ThreadCard can={can} key={thread.start.comment} thread={thread} review={review} />
						))}
						{selection && i === selection.to - 1 && <Slot node={container} />}
					</>
				)}
			/>
			{selection &&
				createPortal(
					<CommentForm
						label="Ask about these lines…"
						heading={tooBig ? "Select up to 50 lines, each ≤ 4000 characters" : `L${selection.from}–${selection.to}`}
						review={review}
						onClose={() => select(undefined)}
						onSave={
							tooBig || files.kind !== "ready"
								? undefined
								: async (body, ctx) => {
										const current = await files.held.plain.read({ path }, ctx);
										if (current.kind !== "text" || current.text !== text)
											throw new Error("Session machine file differs. Reopen the file before commenting.");
										return review.source(
											{
												machine,
												root: parentPath(path)! as FolderPath,
												anchor: { path: name, side: "new", line: selection.from, endLine: selection.to, quote },
												body,
											},
											ctx,
										);
									}
						}
					/>,
					container,
				)}
		</div>
	);
}
