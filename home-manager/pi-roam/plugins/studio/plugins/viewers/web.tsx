import { Button } from "@earendil-works/elanor-react";
import {
	appendedPath,
	collectedByKey,
	defineFacet,
	lastName,
	PluginError,
	type SessionId,
	type Context,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	codeLanguage,
	componentOf,
	Components,
	DescriptionIcon,
	ErrorLine,
	NotAvailable,
	createPortal,
	plugin,
	slotOf,
	useHost,
	useRegistry,
	useHeld,
	useMessages,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { TabMenuActions, type TabShows } from "@earendil-works/pi-roam/v1/web/layout";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { SessionParts, sidePart, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useState, useMemo, useLayoutEffect, useRef, type ReactNode, type ReactElement } from "react";
import {
	type Comparison,
	SnapshotViewer,
	type SnapshotProps,
	FileViewer,
	type FileViewerProps,
	type FileResource,
	type RenderProps,
	type Resource,
	ViewerExtensions,
	type ViewerExtension,
	Viewer,
} from "../../review-sdk/contract.web.ts";
import { Boundary, Host, Editor, Unavailable, mediaOptions, project, type Layers } from "./annotations.tsx";
import { type Surface, projector } from "../../review-sdk/annotations.ts";
import { expand, matchesPatch, withContext, type Expansion, type Direction } from "../../review-sdk/diff-context.ts";
import type { Gap, ParsedPatch } from "../../review-sdk/patch.ts";
import { useOpenFile } from "../../review-sdk/contract.web.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { DiffLines, Slot, type Selection } from "../../review-sdk/diff-lines.tsx";
import { sourceLines, parsePatch } from "../../review-sdk/patch.ts";
import { isMedia } from "../../review-sdk/media.ts";
import { FileReading, type ReadingPosition } from "../../review-sdk/file-reading.ts";
import { MediaSurface } from "../../review-sdk/media-surface.tsx";
import type { RenderMedia } from "../../review-sdk/contract.web.ts";

import { viewers } from "./plugin.ts";
import { messages, pluginTexts } from "./messages.ts";
import { route, resolveChange } from "./route.ts";
import styles from "./viewer.module.css";

function Pane({ session, route: { value } }: SidePartProps<Resource | undefined>) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const [editors, setEditors] = useState(0);
	const identity = JSON.stringify(route.format(value));
	const pin = useCallback(() => {
		side?.open(Viewer, value);
		setEditors((n) => n + 1);
		return () => setEditors((n) => n - 1);
	}, [side, identity]);
	const [revision, refresh] = useState(0);
	if (!value) return <NotAvailable />;
	return (
		<div className={styles.pane} data-resource={value.kind}>
			<header className={styles.bar}>
				<span title={value.path}>{value.path}</span>
				{value.kind === "file" && (
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={() => side?.open(FilePane, { machine: value.machine, path: value.path })}
					>
						{t("openFiles")}
					</Button>
				)}
				<Button density="compact" hierarchy="tertiary" disabled={editors > 0} onClick={() => refresh((n) => n + 1)}>
					{t("reload")}
				</Button>
			</header>
			<div
				key={JSON.stringify([session, route.format(value), revision])}
				className={styles.body}
				data-vcs-diffs={value.kind === "diff" ? "" : undefined}
			>
				{value.kind === "file" ? (
					<Content resource={value} session={session} pin={pin} />
				) : (
					<ComparisonView resource={value} session={session} pin={pin} />
				)}
			</div>
		</div>
	);
}

// Re-resolve the requested path against an authorized listing, including lazy new folders.
// A restored URL cannot supply its own rename source, file status or patch.
function ComparisonView({
	resource,
	session,
	pin,
}: {
	resource: Comparison;
	session: SessionId;
	pin: () => () => void;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Vcs, { session }, [] as const);
	const result = useLoad(hold.kind === "ready" ? hold.held.plain : undefined, async (api, ctx) => {
		const { machine, root, path, range } = resource;
		const at = { machine, folder: root };
		const repo = await api.stack({ at }, ctx);
		if (repo.kind !== "repository" || repo.stack.root !== root) return;
		return resolveChange(path, (folder) => api.files({ at, range, folder }, ctx));
	});
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (result.kind === "failed") return <ErrorLine text={result.error} />;
	if (result.kind !== "ready" || result.stale) return <>{t("loading")}</>;
	if (!result.value) return <>{t("missing")}</>;
	return <Content session={session} resource={{ ...resource, file: result.value }} pin={pin} />;
}

const fileReading = plugin("uesyn.viewers").pageSlot<ReadingPosition>("file-reading", {
	initial: { top: 0, left: 0, page: 1, zoom: 100 },
});

function EmbeddedFile({ session, machine, path, resumeKey, pin, folder, onOpen }: FileViewerProps) {
	const reading = slotOf(useHost(), fileReading, resumeKey);
	const position = useMemo(() => {
		const initial = reading.read();
		const current = { ...initial };
		return { initial, current, remember: (change: Partial<ReadingPosition>) => Object.assign(current, change) };
	}, [reading]);
	const port = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const node = port.current!;
		// The viewport can appear before Files.read resolves or while the mobile tree hides it.
		const observer = new ResizeObserver(() => {
			if (!node.clientHeight || node.scrollHeight < node.clientHeight + position.initial.top) return;
			node.scrollTop = position.initial.top;
			observer.disconnect();
		});
		observer.observe(content.current!);
		observer.observe(node);
		function track() {
			if (!node.clientHeight) return;
			observer.disconnect();
			position.remember({ top: node.scrollTop });
		}
		node.addEventListener("scroll", track);
		return () => {
			observer.disconnect();
			node.removeEventListener("scroll", track);
			reading.set({ ...position.current });
		};
	}, [reading, position]);
	return (
		<div className={styles.body} data-resource="file" ref={port}>
			<div ref={content}>
				<FileReading.Provider value={position}>
					<Content
						key={resumeKey}
						session={session}
						resource={{ kind: "file", machine, path }}
						pin={pin}
						browser={{ folder, onOpen }}
					/>
				</FileReading.Provider>
			</div>
		</div>
	);
}

function Content(props: RenderProps) {
	// The parent remounts on navigation or Reload. Keep provider bindings stable on unrelated renders.
	const [doc] = useState(props);
	const extensions = useRegistry(ViewerExtensions);
	const { active, failed } = useMemo(() => {
		const active: ViewerExtension[] = [];
		const failed: string[] = [];
		// Predicates run before React can isolate individual contributions.
		for (const { value: ext } of extensions?.values() ?? []) {
			try {
				if (ext.accepts(doc.resource)) active.push(ext);
			} catch {
				failed.push(ext.id);
			}
		}
		return { active, failed };
	}, [extensions, doc]);
	const replacement = active.find((ext) => ext.renderer);
	const Renderer = replacement?.renderer;
	const { resource, session } = doc;
	const media: RenderMedia | undefined =
		resource.kind === "file" && isMedia(resource.path)
			? (options) => <MediaSurface {...options} session={session} machine={resource.machine} path={resource.path} />
			: undefined;
	const builtIn = (
		<Host doc={doc} extensions={active}>
			{(layers) =>
				media ? (
					media(mediaOptions(doc, layers))
				) : resource.kind === "file" ? (
					<Source session={session} resource={resource} layers={layers} />
				) : (
					<Patch session={session} resource={resource} layers={layers} />
				)
			}
		</Host>
	);
	return (
		<>
			{failed.map((id) => (
				<Unavailable key={id} label={id} />
			))}
			{active.map(({ id, toolbar: Action }) =>
				Action ? (
					<Boundary key={id} label={id}>
						<Action {...doc} media={media} />
					</Boundary>
				) : null,
			)}
			{replacement && Renderer ? (
				<Boundary key={replacement.id} label={replacement.id} fallback={builtIn}>
					<Renderer {...doc} media={media} />
				</Boundary>
			) : builtIn}
		</>
	);
}
function Source({ session, resource, layers }: { session: SessionId; resource: FileResource; layers: Layers }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Files, { workspace: session, machine: resource.machine }, [] as const);
	const loaded = useLoad(hold.kind === "ready" ? hold.held.plain : undefined, (api, ctx) =>
		api.read({ path: resource.path }, ctx),
	);
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready" || loaded.kind !== "ready" || loaded.stale)
		return loaded.kind === "failed" ? <ErrorLine text={loaded.error} /> : <>{t("loading")}</>;
	const file = loaded.value;
	if (file.kind !== "text") return <>{t("format")}</>;
	return (
		<Lines
			session={session}
			resource={resource}
			layers={layers}
			text={file.text}
			verify={async (ctx) => {
				const current = await hold.held.plain.read({ path: resource.path }, ctx);
				if (current.kind !== "text" || current.text !== file.text) throw new Error(t("fileChanged"));
			}}
		/>
	);
}
type DiffResource = Extract<RenderProps["resource"], Comparison>;
function Patch({ session, resource, layers }: { session: SessionId; resource: DiffResource; layers: Layers }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Vcs, { session }, [] as const);
	const { machine, root, path, range, file } = resource;
	const open = useOpenFile();
	const [large, show] = useState(false);
	const args = { at: { machine, folder: root }, range, path, previous: file.previous };
	const loaded = useLoad(hold.kind === "ready" && !file.binary ? hold.held.plain : undefined, (api, ctx) =>
		api.patch(args, ctx),
	);
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const fullPath = appendedPath(root, path);
	return (
		<>
			<div className={styles.bar}>
				<Button
					density="compact"
					hierarchy="tertiary"
					data-vcs-open-file=""
					disabled={!fullPath || file.status === "deleted"}
					onClick={() => fullPath && open(machine, fullPath)}
				>
					{path}
				</Button>
				<small>
					{t(file.status)} +{file.additions} −{file.deletions}
				</small>
			</div>
			{file.previous && <small>{t("renamedFrom", file.previous)}</small>}
			{file.binary ? (
				<>{t("binary")}</>
			) : loaded.kind === "failed" ? (
				<ErrorLine text={loaded.error} />
			) : hold.kind !== "ready" || loaded.kind !== "ready" || loaded.stale ? (
				<>{t("loading")}</>
			) : loaded.value.text.length > 256 * 1024 && !large ? (
				<Button onClick={() => show(true)}>{t("large")}</Button>
			) : (
				<Lines
					session={session}
					resource={resource}
					layers={layers}
					text={loaded.value.text}
					cut={loaded.value.cut}
					full={
						file.status === "added" || file.status === "deleted" || loaded.value.cut
							? undefined
							: (ctx) => hold.held.plain.patch({ ...args, full: true }, ctx)
					}
					verify={async (ctx) => {
						const fresh = await hold.held.plain.patch(args, ctx);
						if (fresh.text !== loaded.value.text || fresh.cut !== loaded.value.cut) throw new Error(t("diffChanged"));
					}}
				/>
			)}
		</>
	);
}
const readingSlot = plugin("uesyn.viewers").pageSlot<{ stamp?: string; top: number; split: boolean }>("review-reading", {
	initial: { top: 0, split: false },
});
function Snapshot(props: SnapshotProps) {
	const [doc] = useState(props);
	const { t } = useMessages(messages);
	const reading = slotOf(useHost(), readingSlot, doc.resumeKey);
	const [saved] = useState(() => reading.read());
	const stamp = doc.resource.range.to;
	const changed = saved.stamp !== undefined && saved.stamp !== stamp;
	const port = useRef<HTMLDivElement>(null);
	const split = useRef(saved.split);
	useLayoutEffect(() => {
		const node = port.current!;
		let top = changed ? 0 : saved.top;
		// A restored mobile tab can be hidden behind the file list until selected.
		const observer = new ResizeObserver(() => {
			if (!node.clientHeight) return;
			node.scrollTop = top;
			observer.disconnect();
		});
		observer.observe(node);
		function track() {
			if (node.clientHeight) top = node.scrollTop;
		}
		node.addEventListener("scroll", track);
		return () => {
			observer.disconnect();
			node.removeEventListener("scroll", track);
			reading.set({ stamp, top, split: split.current });
		};
	}, [reading, saved, stamp, changed]);
	// Threads verifies the exact Base, Latest digest and selection on its server
	// at post time. Never fetch an ordinary VCS patch for this synthetic range.
	return (
		<div data-vcs-diffs="" className={styles.body} ref={port}>
			{changed && <small role="status">{t("updated")}</small>}
			<Host doc={doc} extensions={[]}>
				{(layers) => (
					<Lines
						session={doc.session}
						readingLayout={split}
						resource={doc.resource}
						text={props.patch}
						controls={props.context}
						layers={layers}
						readOnly={!!props.readOnly}
						verify={async () => {}}
					/>
				)}
			</Host>
		</div>
	);
}

// Copy exactly the path shown in the header (repository-relative for comparisons).
function tabPath(tab: TabShows) {
	return tab.kind === "part" && tab.part === Viewer.part ? route.parse(tab.piece)?.value?.path : undefined;
}

export default defineFacet((host, self) => {
	self.contribute(TabMenuActions, [
		{
			id: viewers.id("copy-path"),
			title: messages.message("copyPath"),
			order: 100,
			appliesTo: (tab) => tabPath(tab) !== undefined,
			async run(tab) {
				const path = tabPath(tab);
				if (!path) return;
				try {
					await navigator.clipboard.writeText(path);
				} catch {
					throw new PluginError(viewers.id("copy-failed"), "Clipboard write failed", {
						message: messages.message("copyFailed"),
					});
				}
			},
		},
	]);
	self.contribute(Components, [componentOf(SnapshotViewer, Snapshot), componentOf(FileViewer, EmbeddedFile)]);
	host.serve(ViewerExtensions, {
		compose: (table, { report }) => collectedByKey<ViewerExtension>(table, (extension) => extension.id, report),
	});
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: Viewer,
			title: messages.message("title"),
			icon: DescriptionIcon,
			component: Pane,
			route,
			placement: "grouped",
			opens: "open",
			tabs: "each",
			keepMounted: true,
			tabTitle: (r) => r && (r.kind === "file" ? "" : "Δ ") + lastName(r.path),
		}),
	]);
});

function Lines({
	readOnly,
	readingLayout,
	controls,
	session,
	resource,
	text,
	cut,
	layers,
	verify,
	full,
}: {
	session: SessionId;
	readOnly?: boolean;
	readingLayout?: { current: boolean };
	controls?: SnapshotProps["context"];
	resource: FileResource | DiffResource;
	text: string | ParsedPatch;
	cut?: boolean;
	layers: Layers;
	verify: (ctx: Context) => Promise<void>;
	full?: (ctx: Context) => Promise<{ text: string; cut: boolean }>;
}) {
	const { t } = useMessages(messages);
	const [split, toggle] = useState(() => readingLayout?.current ?? false);
	useLayoutEffect(() => {
		if (readingLayout) readingLayout.current = split;
	}, [readingLayout, split]);
	const [whole, all] = useState(false);
	const [expansion, change] = useState<Expansion>();
	const base = useMemo(() => {
		if (typeof text !== "string") return text;
		return resource.kind === "file" ? sourceLines(text) : parsePatch(text);
	}, [text, resource]);
	const request = useLoad(full && (expansion || whole) ? base : undefined, async (_, ctx) => {
		const result = await full!(ctx);
		if (result.cut) throw new Error(t("tooLarge"));
		const parsed = parsePatch(result.text);
		if (!matchesPatch(base, parsed)) throw new Error(t("reloadExpand"));
		return { parsed, text: result.text };
	});
	const context = request.kind === "ready" && !request.stale ? request.value : undefined;
	const busy = controls?.busy || (!!(whole || expansion) && request.kind === "loading");
	const parsed = useMemo(
		() =>
			!full || !base.rows.length
				? base
				: whole && context
					? context.parsed
					: withContext(base, context?.parsed, expansion),
		[base, whole, context, expansion, !!full],
	);
	const surface = useMemo(
		(): Surface =>
			resource.kind === "file"
				? { kind: "source", session, resource, patch: parsed }
				: { kind: "diff", session, resource, previous: resource.file.previous, patch: parsed },
		[session, resource, parsed],
	);
	const resolve = useMemo(() => projector(surface), [surface]);
	const { inline, apart } = useMemo(
		() => project(surface, layers.entries, resolve),
		[surface, layers.entries, resolve],
	);
	// Portal cards as well as the new editor: changing layout or expanding a hunk
	// must not discard an in-progress edit/reply when CodeLines replaces its rows.
	const previous = useRef(new Map<string, HTMLElement>());
	const cards = useMemo(() => {
		const nodes = new Map<string, HTMLElement>();
		const portals: ReactNode[] = [];
		const slots = new Map<number, ReactNode[]>();
		// An outdated card can become inline when its hunk is revealed (or
		// vice versa for an ambiguous quote). Move the slot, not the React tree.
		function slot(item: ReactElement) {
			const key = String(item.key);
			const node = previous.current.get(key) ?? document.createElement("div");
			nodes.set(key, node);
			portals.push(createPortal(item, node, key));
			return <Slot node={node} key={key} />;
		}
		const detached = apart.map(slot);
		for (const [row, content] of inline) slots.set(row, content.map(slot));
		return { nodes, slots, portals, detached };
	}, [inline, apart]);
	useLayoutEffect(() => {
		previous.current = cards.nodes;
	}, [cards]);
	const [selection, select] = useState<Selection>();
	const [owner, setOwner] = useState<string>();
	const close = useCallback(() => {
		select(undefined);
		setOwner(undefined);
	}, []);
	const target =
		selection &&
		(resource.kind === "file"
			? { kind: "source" as const, from: selection.from, to: selection.to }
			: { kind: "diff" as const, ...selection });
	const placement = target && resolve(target);
	const rows = new Set(inline.keys());
	const [container] = useState(() => document.createElement("div"));
	const editing = owner !== undefined;
	const line = placement?.kind === "inline" ? placement.row : undefined;
	if (editing && line !== undefined) rows.add(line);
	const quote = useMemo(() => {
		if (!selection || line === undefined || !editing) return [];
		return parsed.rows.flatMap((row) => {
			if (row.kind !== "line") return [];
			const n = row[selection.side];
			return n !== undefined && n >= selection.from && n <= selection.to ? [row.text] : [];
		});
	}, [parsed, selection, line, editing]);
	const root = useRef<HTMLDivElement>(null);
	const [pinned, pin] = useState<number>();
	const anchor = useRef<{ selector: string; offset: number } | undefined>(undefined);
	function reveal(gap: Gap, direction: Direction) {
		if (busy) return;
		const selector = `[data-vcs-line="new:${gap.newStart}"]`;
		const el = root.current?.querySelector(selector);
		if (el && (direction === "up" || gap.position === "start")) {
			// Expanding a long gap may move the anchor into an unvisited block.
			if (controls) pin(gap.newStart);
			anchor.current = { selector, offset: el.getBoundingClientRect().top };
		}
		if (controls) controls.reveal(gap, direction);
		else change((prev) => expand(prev ?? new Map(), gap, direction));
	}
	useLayoutEffect(() => {
		const saved = anchor.current;
		if (!saved || busy) return;
		anchor.current = undefined;
		const el = root.current?.querySelector(saved.selector),
			port = root.current?.closest("[data-vcs-diffs]");
		if (el && port) port.scrollTop += el.getBoundingClientRect().top - saved.offset;
	}, [busy, parsed]);
	return (
		<div ref={root} data-source-lines={resource.kind === "file" ? "" : undefined}>
			<div className={styles.bar}>
				{resource.kind === "diff" && (
					<Button hierarchy="tertiary" density="compact" onClick={() => toggle(!split)}>
						{split ? t("unified") : t("split")}
					</Button>
				)}
				{(full || controls) && base.rows.length > 0 && (
					<Button
						density="compact"
						disabled={layers.blocked || busy || controls?.disabled}
						data-vcs-whole={(controls?.whole ?? whole) ? "on" : "off"}
						aria-pressed={controls ? undefined : whole}
						onClick={controls?.toggle ?? (() => all(!whole))}
					>
						{controls?.whole ? t("changesOnly") : t("allLines")}
					</Button>
				)}
				{selection && <small>{t("lineRange", selection.from, selection.to)}</small>}
				{!readOnly && layers.toolbar}
			</div>
			{controls?.expansionLimit && <small role="status">{t("expansionLimit")}</small>}
			{cut && <>{t("truncated")}</>}
			{request.kind === "failed" && <ErrorLine text={request.error} />}
			{cards.detached}
			{placement?.kind === "unavailable" && <small>{t("expandHidden")}</small>}
			{!parsed.rows.length && <pre>{(typeof text === "string" && text) || t("noText")}</pre>}
			<DiffLines
				progressive={typeof text !== "string"}
				pinned={pinned}
				limit={layers.writer?.tool?.lineLimit}
				parsed={parsed}
				layout={split ? "split" : "unified"}
				language={codeLanguage(lastName(resource.path))}
				selection={selection}
				onExpand={(controls || (full && !whole)) ? reveal : undefined}
				expandDisabled={busy || !!controls?.disabled || !!controls?.expansionLimit || request.kind === "failed"}
				expandStatus={busy ? t("loading") : undefined}
				onSelect={(next, extend) => {
					if (busy) return;
					if (editing) {
						// A shift extension keeps the same owner, form, and lease.
						if (
							!extend ||
							!selection ||
							next.side !== selection.side ||
							!layers.entries.find((e) => e.id === owner)?.tool?.extend
						)
							return;
					} else if (readOnly || layers.blocked) return;
					const chosen =
						extend && selection?.side === next.side
							? { side: next.side, from: Math.min(selection.from, next.from), to: Math.max(selection.to, next.to) }
							: next;
					const available =
						resolve(
							resource.kind === "file"
								? { kind: "source", from: chosen.from, to: chosen.to }
								: { kind: "diff", ...chosen },
						).kind === "inline";
					if (editing && !available) return;
					select(chosen);
					if (!editing && layers.writer && available) setOwner(layers.writer.id);
				}}
				underRows={rows}
				under={(row) => (
					<>
						{cards.slots.get(row)}
						{editing && line === row && <Slot node={container} />}
					</>
				)}
			/>
			{cards.portals}
			{editing &&
				target &&
				createPortal(
					<Editor
						layers={{ ...layers, writer: layers.entries.find((e) => e.id === owner && e.tool) }}
						selection={{ target, lines: quote }}
						close={close}
						verify={async (ctx) => {
							if (line === undefined) throw new Error(t("noSelection"));
							await verify(ctx);
							if (context && full) {
								const fresh = await full(ctx);
								if (fresh.cut || fresh.text !== context.text) throw new Error(t("diffChanged"));
							}
						}}
					/>,
					container,
				)}
		</div>
	);
}
