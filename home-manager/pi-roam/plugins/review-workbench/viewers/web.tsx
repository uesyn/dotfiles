import { Button } from "@earendil-works/elanor-react";
import {
	appendedPath,
	collectedByKey,
	defineFacet,
	lastName,
	type SessionId,
	type Context,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	codeLanguage,
	DescriptionIcon,
	ErrorLine,
	NotAvailable,
	createPortal,
	useRegistry,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { SessionParts, sidePart, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useState, useMemo, useLayoutEffect, useRef, type ReactNode, type ReactElement } from "react";
import {
	type Comparison,
	type FileResource,
	type RenderProps,
	type Resource,
	ViewerExtensions,
	type ViewerExtension,
	Viewer,
} from "../review-sdk/contract.web.ts";
import { Host, Editor, mediaOptions, project, type Layers } from "./annotations.tsx";
import { type Surface, projector } from "../review-sdk/annotations.ts";
import { expand, matchesPatch, withContext, type Expansion, type Direction } from "../review-sdk/diff-context.ts";
import type { Gap } from "../review-sdk/patch.ts";
import { useOpenFile } from "../review-sdk/contract.web.ts";
import { useLoad } from "../review-sdk/load.ts";
import { DiffLines, type Selection } from "../review-sdk/diff-lines.tsx";
import { sourceLines, parsePatch } from "../review-sdk/patch.ts";
import { isMedia } from "../review-sdk/media.ts";
import { MediaSurface } from "../review-sdk/media-surface.tsx";
import type { RenderMedia } from "../review-sdk/contract.web.ts";
import { messages } from "./plugin.ts";
import { route, resolveChange } from "./route.ts";
import styles from "./viewer.module.css";

function Pane({ session, route: { value } }: SidePartProps<Resource | undefined>) {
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
						Open in Files
					</Button>
				)}
				<Button density="compact" hierarchy="tertiary" disabled={editors > 0} onClick={() => refresh((n) => n + 1)}>
					Reload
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
	if (result.kind !== "ready" || result.stale) return <>Loading…</>;
	if (!result.value) return <>This path is no longer in the comparison.</>;
	return <Content session={session} resource={{ ...resource, file: result.value }} pin={pin} />;
}

function Content(props: RenderProps) {
	// The parent remounts on navigation or Reload. Keep provider bindings stable on unrelated renders.
	const [doc] = useState(props);
	const extensions = useRegistry(ViewerExtensions);
	const active = useMemo(
		() => Array.from(extensions?.values() ?? [], (item) => item.value).filter((ext) => ext.accepts(doc.resource)),
		[extensions, doc],
	);
	const Renderer = active.find((ext) => ext.renderer)?.renderer;
	const { resource, session } = doc;
	const media: RenderMedia | undefined =
		resource.kind === "file" && isMedia(resource.path)
			? (options) => <MediaSurface {...options} session={session} machine={resource.machine} path={resource.path} />
			: undefined;
	return (
		<>
			{active.map(({ id, toolbar: Action }) => (Action ? <Action key={id} {...doc} media={media} /> : null))}
			{Renderer ? (
				<Renderer {...doc} media={media} />
			) : (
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
			)}
		</>
	);
}
function Source({ session, resource, layers }: { session: SessionId; resource: FileResource; layers: Layers }) {
	const hold = useHeld(Files, { workspace: session, machine: resource.machine }, [] as const);
	const loaded = useLoad(hold.kind === "ready" ? hold.held.plain : undefined, (api, ctx) =>
		api.read({ path: resource.path }, ctx),
	);
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready" || loaded.kind !== "ready" || loaded.stale)
		return loaded.kind === "failed" ? <ErrorLine text={loaded.error} /> : <>Loading…</>;
	const file = loaded.value;
	if (file.kind !== "text") return <>Use Open in Files to view this format.</>;
	return (
		<Lines
			session={session}
			resource={resource}
			layers={layers}
			text={file.text}
			verify={async (ctx) => {
				const current = await hold.held.plain.read({ path: resource.path }, ctx);
				if (current.kind !== "text" || current.text !== file.text)
					throw new Error("File changed. Reload before commenting.");
			}}
		/>
	);
}
type DiffResource = Extract<RenderProps["resource"], Comparison>;
function Patch({ session, resource, layers }: { session: SessionId; resource: DiffResource; layers: Layers }) {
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
				<button
					type="button"
					data-vcs-open-file=""
					disabled={!fullPath || file.status === "deleted"}
					onClick={() => fullPath && open(machine, fullPath)}
				>
					{path}
				</button>
				<small>
					{file.status} +{file.additions} −{file.deletions}
				</small>
			</div>
			{file.previous && <small>Renamed from {file.previous}</small>}
			{file.binary ? (
				<>Binary file</>
			) : loaded.kind === "failed" ? (
				<ErrorLine text={loaded.error} />
			) : hold.kind !== "ready" || loaded.kind !== "ready" || loaded.stale ? (
				<>Loading…</>
			) : loaded.value.text.length > 256 * 1024 && !large ? (
				<Button onClick={() => show(true)}>Show large diff</Button>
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
						if (fresh.text !== loaded.value.text || fresh.cut !== loaded.value.cut)
							throw new Error("Diff changed. Reload before commenting.");
					}}
				/>
			)}
		</>
	);
}
export default defineFacet((host, self) => {
	host.serve(ViewerExtensions, {
		compose: (table, { report }) => collectedByKey<ViewerExtension>(table, (extension) => extension.id, report),
	});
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
			tabTitle: (r) => r && (r.kind === "diff" ? "Δ " : "") + lastName(r.path),
		}),
	]);
});

// Independent of the visual row, so switching layouts does not unmount a form.
function Slot({ node }: { node: HTMLElement }) {
	const attach = useCallback(
		(slot: HTMLDivElement | null) => {
			if (slot && node.parentElement !== slot) slot.replaceChildren(node);
		},
		[node],
	);
	return <div ref={attach} />;
}
function Lines({
	session,
	resource,
	text,
	cut,
	layers,
	verify,
	full,
}: {
	session: SessionId;
	resource: FileResource | DiffResource;
	text: string;
	cut?: boolean;
	layers: Layers;
	verify: (ctx: Context) => Promise<void>;
	full?: (ctx: Context) => Promise<{ text: string; cut: boolean }>;
}) {
	const [split, toggle] = useState(false);
	const [whole, all] = useState(false);
	const [expansion, change] = useState<Expansion>();
	const base = useMemo(() => (resource.kind === "file" ? sourceLines(text) : parsePatch(text)), [text, resource]);
	const request = useLoad(full && (expansion || whole) ? base : undefined, async (_, ctx) => {
		const result = await full!(ctx);
		if (result.cut) throw new Error("Full diff too large to expand.");
		const parsed = parsePatch(result.text);
		if (!matchesPatch(base, parsed)) throw new Error("Diff changed. Reload before expanding.");
		return { parsed, text: result.text };
	});
	const context = request.kind === "ready" && !request.stale ? request.value : undefined;
	const busy = !!(whole || expansion) && request.kind === "loading";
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
	const anchor = useRef<{ selector: string; offset: number } | undefined>(undefined);
	function reveal(gap: Gap, direction: Direction) {
		if (busy) return;
		const selector = `[data-vcs-line="new:${gap.newStart}"]`;
		const el = root.current?.querySelector(selector);
		if (el && (direction === "up" || gap.position === "start"))
			anchor.current = { selector, offset: el.getBoundingClientRect().top };
		change((prev) => expand(prev ?? new Map(), gap, direction));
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
					<Button density="compact" onClick={() => toggle(!split)}>
						{split ? "Unified" : "Split"}
					</Button>
				)}
				{full && base.rows.length > 0 && (
					<Button
						density="compact"
						disabled={layers.blocked || busy}
						data-vcs-whole={whole ? "on" : "off"}
						onClick={() => all(!whole)}
					>
						All lines
					</Button>
				)}
				{selection && (
					<small>
						L{selection.from}–{selection.to}
					</small>
				)}
				{layers.toolbar}
			</div>
			{cut && <>Truncated patch</>}
			{request.kind === "failed" && <ErrorLine text={request.error} />}
			{cards.detached}
			{placement?.kind === "unavailable" && <small>Expand the hidden lines before selecting this range.</small>}
			{!parsed.rows.length && <pre>{text || "No text changes"}</pre>}
			<DiffLines
				limit={layers.writer?.tool?.lineLimit}
				parsed={parsed}
				layout={split ? "split" : "unified"}
				language={codeLanguage(lastName(resource.path))}
				selection={selection}
				onExpand={full && !whole ? reveal : undefined}
				expandDisabled={busy || request.kind === "failed"}
				expandStatus={busy ? "Loading…" : undefined}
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
					} else if (layers.blocked) return;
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
							if (line === undefined) throw new Error("Selection unavailable.");
							await verify(ctx);
							if (context && full) {
								const fresh = await full(ctx);
								if (fresh.cut || fresh.text !== context.text)
									throw new Error("Diff changed. Reload before commenting.");
							}
						}}
					/>,
					container,
				)}
		</div>
	);
}
