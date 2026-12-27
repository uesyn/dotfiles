// Shared by Explorer and the legacy combined review tab. Counts come from an optional page component.
import { Button, FileTree, IconButton, Text } from "@earendil-works/elanor-react";
import { bool, lastName, parentPath, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files, FolderListing, type FolderEntry } from "@earendil-works/pi-roam/v1/files";
import {
	ArrowBackIcon,
	ChatBubbleIcon,
	ErrorLine,
	FolderOpenIcon,
	VisibilityIcon,
	VisibilityOffIcon,
	LinkIcon,
	NotAvailable,
	plugin,
	RefreshIcon,
	useAction,
	useComponent,
	useHeld,
	useHeldEach,
	usePageSlot,
	useScreenId,
	type PlainAccess,
} from "@earendil-works/pi-roam/v1/web";
import { FilePicker } from "@earendil-works/pi-roam/v1/web/files";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { countedTree } from "./tree.ts";
import { FileIndex } from "./contract.web.ts";
import { LoadSlots, useLoad } from "./load.ts";
import "./tree.css";

// pi.files keeps its own preference private. Store ours per person/device through the public page API.
const ShowHidden = plugin("local.explorer").pageSlot("show-hidden", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
type Scope = { session: SessionId; machine: MachineId; current: string | undefined; onPick: (path: string) => void };
export function SourceBrowser({
	folder,
	active,
	onCancel,
	...scope
}: Scope & { folder: string | undefined; active: boolean; onCancel?: () => void }) {
	const Picker = useComponent(FilePicker);
	const Index = useComponent(FileIndex);
	const [start, setStart] = useState<string>();
	const [expanded, setExpanded] = useState<string[]>([]);
	const [hidden, setHidden] = usePageSlot(ShowHidden);
	const scroll = useRef(0);
	const filteredScroll = useRef(0);
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const [filtered, setFiltered] = useState(false);
	if (!active) return null;
	const { current } = scope;
	const controls = (
		<>
			{current && onCancel && (
				<IconButton hierarchy="tertiary" aria-label="Cancel" title="Cancel" onClick={onCancel}>
					<ArrowBackIcon />
				</IconButton>
			)}
			{folder && !start && (
				<span className="pi-review-tree-browseRoot" title={folder}>
					{lastName(folder) || folder}
				</span>
			)}
			{folder &&
				Picker &&
				(start ? (
					<Button hierarchy="tertiary" data-threads-switch-browser="" onClick={() => setStart(undefined)}>
						{"Tree"}
					</Button>
				) : (
					<IconButton
						hierarchy="tertiary"
						data-threads-switch-browser=""
						aria-label="Browse folders"
						title="Browse folders"
						onClick={() => setStart((current && parentPath(current)) || folder)}
					>
						<FolderOpenIcon />
					</IconButton>
				))}
		</>
	);
	if (!folder || start)
		return Picker ? (
			<div className="pi-review-tree-changes">
				<div className="pi-review-tree-browseBar">{controls}</div>
				<Picker
					frame="inline"
					workspace={scope.session}
					machine={scope.machine}
					start={start ?? (current ? parentPath(current) : folder)}
					onPick={(path) => {
						if (start) setStart(parentPath(path) ?? start);
						scope.onPick(path);
					}}
					onClose={() => (current && onCancel ? onCancel() : setStart(undefined))}
				/>
			</div>
		) : (
			<NotAvailable />
		);
	const tree = (counts?: ReadonlyMap<string, number>, indexError?: string) => (
		<Tree
			counts={counts}
			indexError={indexError}
			collapsed={collapsed}
			onCollapsed={setCollapsed}
			filtered={!!Index && filtered}
			{...scope}
			folder={folder}
			expanded={expanded}
			onExpanded={setExpanded}
			scroll={Index && filtered ? filteredScroll : scroll}
			hidden={hidden}
			onBrowse={setStart}
		>
			{controls}
			{Index && (
				<IconButton
					hierarchy="tertiary"
					data-threads-filter=""
					aria-label="Only files with threads"
					title={filtered ? "Show all files" : "Only files with threads"}
					aria-pressed={filtered}
					onClick={() => setFiltered(!filtered)}
				>
					<ChatBubbleIcon />
				</IconButton>
			)}
			<IconButton
				hierarchy="tertiary"
				data-threads-hidden=""
				aria-label="Show hidden files"
				title={hidden ? "Hide hidden files" : "Show hidden files"}
				aria-pressed={hidden}
				onClick={() => setHidden(!hidden)}
			>
				{hidden ? <VisibilityIcon /> : <VisibilityOffIcon />}
			</IconButton>
		</Tree>
	);
	return Index ? (
		<Index session={scope.session} machine={scope.machine} folder={folder} hidden={hidden}>
			{tree}
		</Index>
	) : (
		tree()
	);
}

type Calls = PlainAccess<typeof FolderListing>;
type Node = { id: string; name: string; children?: readonly Node[]; entry?: FolderEntry; count?: number; more?: Calls };
// Elanor memoizes rows by node identity. Reuse files and collapsed folders while their entries are unchanged.
const leaves = new WeakMap<FolderEntry, Node>();
function leaf(entry: FolderEntry) {
	let node = leaves.get(entry);
	if (!node) {
		node = { id: entry.path, name: entry.name, entry, ...(entry.kind === "directory" ? { children: [] } : {}) };
		leaves.set(entry, node);
	}
	return node;
}

const fields = ["entries", "status"] as const;
function useTreeListings(
	enabled: boolean,
	{
		session,
		machine,
		folder,
		expanded,
		hidden,
	}: Pick<Scope, "session" | "machine"> & { folder: string; expanded: readonly string[]; hidden: boolean },
) {
	const screen = useScreenId();
	const params = useMemo(() => {
		// Remember descendants of a collapsed folder without holding their listings.
		if (!enabled) return [];
		const open = new Set(expanded);
		const shown = expanded.filter((path) => {
			for (let p = parentPath(path); p !== folder; p = parentPath(p)) {
				if (!p || !open.has(p)) return false;
			}
			return true;
		});
		return [folder, ...shown].map((path) => ({ workspace: session, machine, path, screen, folders: false, hidden }));
	}, [enabled, session, machine, folder, screen, expanded, hidden]);
	const holds = useHeldEach(FolderListing, params, fields);
	const { items, loading } = useMemo(() => {
		const listings = new Map(params.map(({ path }, i) => [path, holds[i]]));
		let loading = false;
		function rows(path: string): Node[] {
			const listing = listings.get(path);
			const note = (name: string): Node[] => [{ id: `note:${path}`, name }];
			if (!listing || listing.kind === "loading") {
				loading = true;
				return note("Loading…");
			}
			if (listing.kind === "failed") return note(listing.error);
			if (listing.kind === "unavailable") return note(listing.why || "Folder unavailable");
			const { entries, status } = listing.held.data;
			if (status.kind === "failed") return note(status.details || "Folder unavailable");
			if (status.kind === "reading") loading = true;
			if (!entries.rows.length) return note(status.kind === "reading" ? "Loading…" : "Empty folder");
			const result = entries.rows.map((entry) =>
				entry.kind === "directory" && listings.has(entry.path)
					? { ...leaf(entry), children: rows(entry.path) }
					: leaf(entry),
			);
			if (entries.moreAfter) result.push({ id: `more:${path}`, name: "Show more", more: listing.held.plain });
			return result;
		}
		const items = enabled ? rows(folder) : [];
		return { items, loading };
	}, [enabled, params, holds, folder]);
	const refresh = useAction();
	const reload = () =>
		void refresh.run(async (ctx) => {
			const slots = new LoadSlots(4);
			await Promise.all(
				holds.map((h) =>
					h.kind === "ready" ? slots.run(() => h.held.plain.refresh({}, ctx), ctx.abortSignal) : undefined,
				),
			);
		});
	return { items, loading, refresh, reload };
}

// Probe each distinct anchor once, not every sibling in each directory. Keep the request key
// stable across replies and resolution changes. Opening a file releases the holds and aborts probes.
const emptyCounts = new Map<string, number>();
function useIndexedListings(
	filtered: boolean,
	api: PlainAccess<typeof Files> | undefined,
	folder: string,
	counts: ReadonlyMap<string, number> | undefined,
) {
	const entries = counts ?? emptyCounts;
	const paths = useMemo(() => JSON.stringify([...entries.keys()].sort()), [entries]);
	const [version, setVersion] = useState(0);
	const ready = filtered && counts !== undefined;
	const request = useMemo(() => (ready && api ? { api, paths, version } : undefined), [ready, api, paths, version]);
	const result = useLoad(request, async ({ api }, ctx) => {
		const slots = new LoadSlots(4);
		const present = new Set<string>();
		let failed = false;
		await Promise.all(
			[...entries.keys()].map((path) =>
				slots.run(async () => {
					try {
						const found = await api.entry({ folder: parentPath(path)!, name: lastName(path) }, ctx);
						if (found.kind === "present" && found.entry.kind === "file") present.add(path);
					} catch {
						ctx.abortSignal?.throwIfAborted();
						failed = true;
					}
				}, ctx.abortSignal),
			),
		);
		return { present, failed };
	});
	const checked = result.kind === "ready" && !result.stale ? result.value : undefined;
	const tree = useMemo(() => countedTree(folder, entries, checked?.present ?? new Set()), [folder, entries, checked]);
	return {
		...tree,
		loading: result.kind === "loading" || (result.kind === "ready" && result.stale),
		failed: checked?.failed,
		error: result.kind === "failed" ? result.error : undefined,
		reload: () => setVersion((v) => v + 1),
	};
}

// Restore once, after the expanded branches have arrived. If the toolbar wrapped or the folder changed,
// prefer keeping the selected row visible over forcing the old pixel offset.
function TreeViewport({
	scroll,
	loading,
	children,
}: {
	scroll: RefObject<number>;
	loading: boolean;
	children: ReactNode;
}) {
	const viewport = useRef<HTMLDivElement>(null);
	const restore = useRef(true);
	useLayoutEffect(() => {
		const el = viewport.current;
		return () => {
			if (el && el.clientHeight) scroll.current = el.scrollTop;
		};
	}, [scroll]);
	useLayoutEffect(() => {
		const el = viewport.current;
		if (!el || loading || !restore.current) return;
		restore.current = false;
		if (scroll.current > 0) el.scrollTop = scroll.current;
		el.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
	}, [loading, scroll]);
	return (
		<div ref={viewport} className="pi-review-tree-fileScroll" data-threads-tree="">
			{children}
		</div>
	);
}

function Tree({
	counts,
	indexError,
	collapsed,
	onCollapsed,
	filtered,
	folder,
	session,
	machine,
	current,
	onPick,
	expanded,
	onExpanded,
	hidden,
	scroll,
	onBrowse,
	children,
}: Scope & {
	counts?: ReadonlyMap<string, number>;
	indexError?: string;
	collapsed: ReadonlySet<string>;
	onCollapsed: (paths: Set<string>) => void;
	filtered: boolean;
	folder: string;
	expanded: string[];
	onExpanded: (paths: string[]) => void;
	hidden: boolean;
	scroll: RefObject<number>;
	onBrowse: (folder: string) => void;
	children: ReactNode;
}) {
	const files = useHeld(Files, { workspace: session, machine }, [] as const);
	const api = files.kind === "ready" ? files.held.plain : undefined;
	const normal = useTreeListings(!filtered, { session, machine, folder, expanded, hidden });
	const indexed = useIndexedListings(filtered, api, folder, counts);
	const loading = filtered ? indexed.loading : normal.loading;
	const pending = filtered ? indexed.loading && !!counts && !!api : normal.refresh.pending;
	const error = filtered
		? (indexed.error ?? (indexed.failed ? "Some files could not be checked. Refresh to retry." : undefined))
		: normal.refresh.error;
	const shown = useMemo(
		() => (filtered ? indexed.folders.filter((path) => !collapsed.has(path)) : expanded),
		[filtered, indexed.folders, collapsed, expanded],
	);
	const link = useAction(api);
	const latest = useRef(0);
	const [lookup, setLookup] = useState<{ path: string; error?: string }>();
	const cancelLookup = useCallback(() => {
		latest.current++;
		setLookup(undefined);
	}, []);
	useLayoutEffect(() => {
		cancelLookup();
		return () => {
			latest.current++;
		};
	}, [filtered, hidden, cancelLookup]);
	const open = useCallback(
		async (entry: FolderEntry) => {
			if (entry.kind !== "symlink") {
				cancelLookup();
				return onPick(entry.path);
			}
			const request = ++latest.current;
			if (!api) return;
			setLookup({ path: entry.path });
			const result = await link.overlap((ctx) => api.info({ path: entry.path }, ctx));
			if (latest.current !== request) return;
			if (result.kind === "failed") {
				setLookup({ path: entry.path, error: result.error });
				return;
			}
			setLookup(undefined);
			// Do not recursively expand a directory link: its target may be an ancestor.
			if (result.value.kind === "directory") onBrowse(result.value.path);
			else onPick(result.value.path);
		},
		[api, cancelLookup, link.overlap, onPick, onBrowse],
	);
	const row = useCallback(
		({ node }: { node: Node }) => {
			if (node.more) return <More calls={node.more} />;
			const { entry } = node;
			if (node.count !== undefined)
				return (
					<FileTree.Item
						render={<button type="button" />}
						title={node.id}
						onClick={node.children ? undefined : () => onPick(node.id)}
					>
						<FileTree.ItemIcon />
						<FileTree.ItemLabel>{node.name}</FileTree.ItemLabel>
						<span
							className="pi-review-tree-treeCount"
							data-threads-count={node.count}
							aria-label={`${node.count} threads`}
						>
							{node.count}
						</span>
					</FileTree.Item>
				);
			if (!entry)
				return (
					<FileTree.Item>
						<FileTree.ItemLabel className="pi-review-tree-hint">{node.name}</FileTree.ItemLabel>
					</FileTree.Item>
				);
			const symlink = entry.kind === "symlink";
			return (
				<FileTree.Item
					render={<button type="button" disabled={symlink && !api} />}
					title={entry.path}
					aria-disabled={(symlink && !api) || undefined}
					onClick={entry.kind === "directory" ? undefined : () => void open(entry)}
				>
					<FileTree.ItemIcon>{symlink ? <LinkIcon /> : undefined}</FileTree.ItemIcon>
					<FileTree.ItemLabel>{node.name}</FileTree.ItemLabel>
					{counts?.has(entry.path) && (
						<span className="pi-review-tree-treeCount" data-review-count="">
							{counts.get(entry.path)}
						</span>
					)}
				</FileTree.Item>
			);
		},
		[open, api, onPick, counts],
	);
	return (
		<div className="pi-review-tree-changes">
			<div className="pi-review-tree-browseBar">
				{children}
				<IconButton
					hierarchy="tertiary"
					data-threads-refresh=""
					aria-label="Refresh"
					title="Refresh"
					disabled={pending}
					aria-busy={pending}
					onClick={() => {
						cancelLookup();
						if (filtered) indexed.reload();
						else normal.reload();
					}}
				>
					<RefreshIcon />
				</IconButton>
			</div>
			{error && <ErrorLine text={error} />}
			{lookup &&
				(lookup.error ? (
					<div data-threads-link-error="">
						<ErrorLine text={lookup.error} />
					</div>
				) : (
					<Text role="status">
						{lastName(lookup.path)} · {"Loading…"}
					</Text>
				))}
			<TreeViewport key={filtered ? "indexed" : "all"} scroll={scroll} loading={loading}>
				{filtered && indexError ? (
					<ErrorLine text={indexError} />
				) : files.kind === "failed" ? (
					<ErrorLine text={files.error} />
				) : files.kind === "unavailable" ? (
					<NotAvailable />
				) : filtered && loading ? (
					<Text>Loading…</Text>
				) : filtered && !indexed.items.length ? (
					<Text className="pi-review-tree-hint">No visible files with threads in this folder.</Text>
				) : (
					<FileTree.Root<Node>
						className="pi-review-tree-browseTree"
						aria-label={folder}
						items={filtered ? indexed.items : normal.items}
						currentId={current ?? null}
						expanded={shown}
						onExpandedChange={(next) => {
							cancelLookup();
							if (!filtered) return onExpanded(next);
							const open = new Set(next);
							onCollapsed(new Set(indexed.folders.filter((path) => !open.has(path))));
						}}
					>
						{row}
					</FileTree.Root>
				)}
			</TreeViewport>
		</div>
	);
}

function More({ calls }: { calls: Calls }) {
	const action = useAction(calls);
	return (
		<FileTree.Item
			render={<button type="button" disabled={action.pending} />}
			onClick={() => void action.run((ctx) => calls.more({}, ctx))}
		>
			<FileTree.ItemLabel>{action.error ?? (action.pending ? "Loading…" : "Show more")}</FileTree.ItemLabel>
		</FileTree.Item>
	);
}
