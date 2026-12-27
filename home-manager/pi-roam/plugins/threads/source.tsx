import { idOf, lastName, parentPath, appendedPath, type SessionId, type FolderPath } from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Slot } from "./file-section.tsx";
import { Button, Text } from "@earendil-works/elanor-react";
import { messages } from "./messages.ts";
import {
	useMessages,
	ErrorLine,
	NotAvailable,
	createPortal,
	codeLanguage,
	CodeText,
	useThings,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SourceBrowser } from "pi-review-kit/source-tree.tsx";
import { useLoad } from "pi-review-kit/load.ts";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { Vcs, QUOTE_LINES_MAX, type Anchor } from "./contract.ts";
import { DiffLines, type Selection } from "pi-review-kit/diff-lines.tsx";
import { sourceLines } from "pi-review-kit/patch.ts";
import { threadsOf, placeThreads } from "./anchors.ts";
import { CommentForm, EditorScope, ThreadCard, useEditors } from "./comments.tsx";
import { Media, type RegionFocus } from "./media.tsx";
import { isMedia } from "pi-review-kit/media.ts";
import { MediaSurface } from "pi-review-kit/media-surface.tsx";
import { Batch, RegionNavigation } from "./batch.tsx";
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
type ChangesLink = { onChanges: (anchor: Anchor) => void };
export function FilesPane({ session, conversation, onChanges }: Area & ChangesLink) {
	const { t } = useMessages(messages);
	const location = useConversationLocation(session, conversation);
	const devices = useThings(session, { kind: ThisDevice });
	if (location.kind === "failed") return <ErrorLine text={location.error} />;
	if (location.kind === "unavailable") return <NotAvailable />;
	if (location.kind === "loading") return <Text>{t("loading")}</Text>;
	const local = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine = location.chosen?.machine ?? (local && idOf(Machine, local));
	if (!machine) return devices.kind === "loading" ? <Text>{t("loading")}</Text> : <NotAvailable />;
	const folder = location.chosen?.folder;
	return (
		<BrowseFiles
			key={JSON.stringify([session, location.key, machine, folder])}
			session={session}
			machine={machine}
			folder={folder}
			onChanges={onChanges}
		/>
	);
}

type FileScope = { session: SessionId; machine: MachineId };
function BrowseFiles({ folder, onChanges, ...scope }: FileScope & ChangesLink & { folder?: string }) {
	const { t } = useMessages(messages);
	const [picked, setPicked] = useState<{ path: string; version: number; focus?: RegionFocus }>();
	const path = picked?.path;
	const name = path ? lastName(path) : "";
	const [picking, setPicking] = useState(true);
	const { register, blocked } = useEditors();
	const pick = useCallback((next: string) => {
		// Reopening the same file must also reload it and reset its selection.
		setPicked((prev) => ({ path: next, version: (prev?.version ?? 0) + 1 }));
		setPicking(false);
	}, []);
	return (
		<>
			<SourceBrowser
				{...scope}
				folder={folder}
				active={picking}
				current={path}
				onPick={pick}
				onCancel={() => setPicking(false)}
			/>
			{path && (
				<div className={styles.changes} hidden={picking} key={picked?.version}>
					<button
						className={styles.sourcePath}
						type="button"
						disabled={blocked}
						title={blocked ? t("finishEditor") : `${t("pickFile")}: ${path}`}
						onClick={() => setPicking(true)}
					>
						<span className={styles.sourceLabel}>
							<span className={styles.folder}>{path.slice(0, path.length - name.length)}</span>
							<span className={styles.name}>{name}</span>
						</span>
						<span aria-hidden="true">▾</span>
					</button>
					<div className={styles.fileScroll}>
						<EditorScope value={register}>
							<RegionNavigation
								value={{
									machine: scope.machine,
									blocked,
									jump: (row) => {
										const next = appendedPath(row.anchor.root, row.anchor.path);
										if (next)
											setPicked((prev) => ({
												path: next,
												version: prev?.path === next ? prev.version : (prev?.version ?? 0) + 1,
												focus: { comment: row.comment, region: row.anchor.region! },
											}));
									},
								}}
							>
								{isMedia(name) ? (
									<Media {...scope} path={path} focus={picked?.focus} render={options => <MediaSurface {...scope} path={path} {...options}/>} />
								) : (
									<PickedSource {...scope} path={path} onChanges={onChanges} />
								)}
							</RegionNavigation>
						</EditorScope>
					</div>
				</div>
			)}
		</>
	);
}

export function PickedSource({ path, ...scope }: FileScope & ChangesLink & { path: string }) {
	const { t } = useMessages(messages);
	const files = useHeld(Files, { workspace: scope.session, machine: scope.machine }, [] as const);
	const ready = files.kind === "ready" ? files.held.plain : undefined;
	const loaded = useLoad(ready, (api, ctx) => api.read({ path }, ctx));
	if (files.kind === "unavailable") return <NotAvailable />;
	if (files.kind === "failed") return <ErrorLine text={files.error} />;
	if (loaded.kind === "failed") return <ErrorLine text={loaded.error} />;
	if (loaded.kind === "loading" || loaded.stale) return <Text>{t("loading")}</Text>;
	if (loaded.value.kind !== "text") return <ErrorLine text={t("tooLarge")} />;
	return <Annotated {...scope} path={path} name={lastName(path)} text={loaded.value.text} />;
}

function MachineSource({ session, conversation, ...code }: Code & Area) {
	const location = useConversationLocation(session, conversation);
	const devices = useThings(session, { kind: ThisDevice });
	const local = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine =
		location.kind === "ready" ? (location.chosen?.machine ?? (local ? idOf(Machine, local) : undefined)) : undefined;
	return machine ? <Annotated key={machine} machine={machine} session={session} {...code} /> : <ReadOnly {...code} />;
}
const fields = ["comments"] as const;
function Annotated({ session, machine, onChanges, ...code }: Code & FileScope & Partial<ChangesLink>) {
	const { t } = useMessages(messages);
	const { path, name, text, line } = code;
	const hold = useHeld(Vcs, { session }, fields);
	const files = useHeld(Files, { workspace: session, machine }, [] as const);
	const [selection, select] = useState<Selection>();
	const [container] = useState(() => document.createElement("div"));
	const parsed = useMemo(() => sourceLines(text), [text]);
	const comments = hold.kind === "ready" ? hold.held.data.comments.rows : undefined;
	const { placed, before } = useMemo(() => {
		const here = threadsOf(comments ?? []).filter(
			({ start: { anchor: a } }) => !a.region && a.machine === machine && appendedPath(a.root, a.path) === path,
		);
		// Old-side line numbers refer to a different revision, never to this working file.
		return {
			placed: placeThreads(
				parsed.rows,
				here.filter(({ start }) => start.anchor.side === "new"),
			),
			before: here.filter(({ start }) => start.anchor.side === "old"),
		};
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
				<Text className={styles.hint}>{t("selectLines")}</Text>
				<Batch comments={comments} review={review} />
			</div>
			{onChanges && before.map((thread) => {
				const { anchor, comment } = thread.start;
				// Old-side comments on one file can refer to different comparisons.
				return (
					<div key={comment}>
						<div className={styles.bar}>
							<Text className={styles.hint}>{t("oldThreads")}</Text>
							<Button
								data-threads-open-changes=""
								density="compact"
								hierarchy="tertiary"
								onClick={() => onChanges(anchor)}
							>
								{t("changesTab")}
							</Button>
						</div>
						<ThreadCard thread={thread} apart="elsewhere" review={review} />
					</div>
				);
			})}
			{placed.outdated.map((thread) => (
				<ThreadCard key={thread.start.comment} thread={thread} apart="outdated" review={review} />
			))}
			<DiffLines limit={QUOTE_LINES_MAX}
				layout="unified"
				parsed={parsed}
				language={codeLanguage(name)}
				mark={line}
				selection={selection}
				onSelect={(s, extend) =>
					select((prev) =>
						prev && extend ? { side: "new", from: Math.min(prev.from, s.from), to: Math.max(prev.to, s.to) } : s,
					)
				}
				underRows={underRows}
				under={(i) => (
					<>
						{placed.at.get(i)?.map((thread) => (
							<ThreadCard key={thread.start.comment} thread={thread} review={review} />
						))}
						{selection && i === selection.to - 1 && <Slot container={container} />}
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
