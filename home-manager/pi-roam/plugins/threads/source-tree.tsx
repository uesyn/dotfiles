// Threads → Files. Keep navigation state across picks, but hold listings only while browsing.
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
	useMessages,
	usePageSlot,
	useScreenId,
	type PlainAccess,
} from "@earendil-works/pi-roam/v1/web";
import { FilePicker } from "@earendil-works/pi-roam/v1/web/files";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { threadedPaths, threadTree } from "./anchors.ts";
import { Vcs } from "./contract.ts";
import { LoadSlots, useLoad } from "./load.ts";
import { messages } from "./messages.ts";
import styles from "./vcs.module.css";

// pi.files keeps its own preference private. Store ours per person/device through the public page API.
const ShowHidden = plugin("local.threads").pageSlot("show-hidden", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
type Scope = { session: SessionId; machine: MachineId; current: string | undefined; onPick: (path: string) => void };
export function SourceBrowser({
	folder,
	active,
	onCancel,
	...scope
}: Scope & { folder: string | undefined; active: boolean; onCancel: () => void }) {
	const { t } = useMessages(messages);
	const Picker = useComponent(FilePicker);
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
			{current && (
				<IconButton hierarchy="tertiary" aria-label={t("cancel")} title={t("cancel")} onClick={onCancel}>
					<ArrowBackIcon />
				</IconButton>
			)}
			{folder && !start && (
				<span className={styles.browseRoot} title={folder}>
					{lastName(folder) || folder}
				</span>
			)}
			{folder &&
				Picker &&
				(start ? (
					<Button hierarchy="tertiary" data-threads-switch-browser="" onClick={() => setStart(undefined)}>
						{t("treeView")}
					</Button>
				) : (
					<IconButton
						hierarchy="tertiary"
						data-threads-switch-browser=""
						aria-label={t("browseFolders")}
						title={t("browseFolders")}
						onClick={() => setStart((current && parentPath(current)) || folder)}
					>
						<FolderOpenIcon />
					</IconButton>
				))}
		</>
	);
	if (!folder || start)
		return Picker ? (
			<div className={styles.changes}>
				<div className={styles.browseBar}>{controls}</div>
				<Picker
					frame="inline"
					workspace={scope.session}
					machine={scope.machine}
					start={start ?? (current ? parentPath(current) : folder)}
					onPick={(path) => {
						if (start) setStart(parentPath(path) ?? start);
						scope.onPick(path);
					}}
					onClose={() => (current ? onCancel() : setStart(undefined))}
				/>
			</div>
		) : (
			<NotAvailable />
		);
	return (
		<Tree
			collapsed={collapsed}
			onCollapsed={setCollapsed}
			filtered={filtered}
			{...scope}
			folder={folder}
			expanded={expanded}
			onExpanded={setExpanded}
			scroll={filtered ? filteredScroll : scroll}
			hidden={hidden}
			onBrowse={setStart}
		>
			{controls}
			<IconButton
				hierarchy="tertiary"
				data-threads-filter=""
				aria-label={t("onlyThreaded")}
				title={t(filtered ? "allTreeFiles" : "onlyThreaded")}
				aria-pressed={filtered}
				onClick={() => setFiltered(!filtered)}
			>
				<ChatBubbleIcon />
			</IconButton>
			<IconButton
				hierarchy="tertiary"
				data-threads-hidden=""
				aria-label={t("showHidden")}
				title={t(hidden ? "hideHidden" : "showHidden")}
				aria-pressed={hidden}
				onClick={() => setHidden(!hidden)}
			>
				{hidden ? <VisibilityIcon /> : <VisibilityOffIcon />}
			</IconButton>
		</Tree>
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
	const { t } = useMessages(messages);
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
				return note(t("loading"));
			}
			if (listing.kind === "failed") return note(listing.error);
			if (listing.kind === "unavailable") return note(listing.why || t("folderUnavailable"));
			const { entries, status } = listing.held.data;
			if (status.kind === "failed") return note(status.details || t("folderUnavailable"));
			if (status.kind === "reading") loading = true;
			if (!entries.rows.length) return note(t(status.kind === "reading" ? "loading" : "emptyFolder"));
			const result = entries.rows.map((entry) =>
				entry.kind === "directory" && listings.has(entry.path)
					? { ...leaf(entry), children: rows(entry.path) }
					: leaf(entry),
			);
			if (entries.moreAfter) result.push({ id: `more:${path}`, name: t("showMore"), more: listing.held.plain });
			return result;
		}
		const items = enabled ? rows(folder) : [];
		return { items, loading };
	}, [enabled, params, holds, folder, t]);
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
function useThreadListings(
	filtered: boolean,
	api: PlainAccess<typeof Files> | undefined,
	session: SessionId,
	machine: MachineId,
	folder: string,
	hidden: boolean,
) {
	const [review] = useHeldEach(Vcs, filtered ? [{ session }] : [], ["comments"] as const);
	const comments = review?.kind === "ready" ? review.held.data.comments.rows : undefined;
	const counts = useMemo(
		() => threadedPaths(comments ?? [], machine, folder, hidden),
		[comments, machine, folder, hidden],
	);
	const paths = useMemo(() => JSON.stringify([...counts.keys()].sort()), [counts]);
	const [version, setVersion] = useState(0);
	const ready = comments !== undefined;
	const request = useMemo(() => (ready && api ? { api, paths, version } : undefined), [ready, api, paths, version]);
	const result = useLoad(request, async ({ api }, ctx) => {
		const slots = new LoadSlots(4);
		const present = new Set<string>();
		let failed = false;
		await Promise.all(
			[...counts.keys()].map((path) =>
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
	const tree = useMemo(() => threadTree(folder, counts, checked?.present ?? new Set()), [folder, counts, checked]);
	return {
		...tree,
		review,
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
		<div ref={viewport} className={styles.fileScroll} data-threads-tree="">
			{children}
		</div>
	);
}

function Tree({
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
	const { t } = useMessages(messages);
	const files = useHeld(Files, { workspace: session, machine }, [] as const);
	const api = files.kind === "ready" ? files.held.plain : undefined;
	const normal = useTreeListings(!filtered, { session, machine, folder, expanded, hidden });
	const threads = useThreadListings(filtered, api, session, machine, folder, hidden);
	const { review } = threads;
	const loading = filtered ? threads.loading : normal.loading;
	const pending = filtered ? threads.loading && review?.kind === "ready" && !!api : normal.refresh.pending;
	const error = filtered
		? (threads.error ?? (threads.failed ? t("threadCheckFailed") : undefined))
		: normal.refresh.error;
	const shown = useMemo(
		() => (filtered ? threads.folders.filter((path) => !collapsed.has(path)) : expanded),
		[filtered, threads.folders, collapsed, expanded],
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
			const request = ++latest.current;
			if (entry.kind !== "symlink") return onPick(entry.path);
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
		[api, link.overlap, onPick, onBrowse],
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
							className={styles.treeCount}
							data-threads-count={node.count}
							aria-label={t("threadCount", node.count)}
						>
							{node.count}
						</span>
					</FileTree.Item>
				);
			if (!entry)
				return (
					<FileTree.Item>
						<FileTree.ItemLabel className={styles.hint}>{node.name}</FileTree.ItemLabel>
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
				</FileTree.Item>
			);
		},
		[open, api, onPick, t],
	);
	return (
		<div className={styles.changes}>
			<div className={styles.browseBar}>
				{children}
				<IconButton
					hierarchy="tertiary"
					data-threads-refresh=""
					aria-label={t("refresh")}
					title={t("refresh")}
					disabled={pending}
					aria-busy={pending}
					onClick={() => {
						cancelLookup();
						if (filtered) threads.reload();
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
						{lastName(lookup.path)} · {t("loading")}
					</Text>
				))}
			<TreeViewport key={filtered ? "threads" : "all"} scroll={scroll} loading={loading}>
				{review?.kind === "loading" ? (
					<Text>{t("loading")}</Text>
				) : review?.kind === "failed" ? (
					<ErrorLine text={review.error} />
				) : review?.kind === "unavailable" ? (
					<NotAvailable />
				) : files.kind === "failed" ? (
					<ErrorLine text={files.error} />
				) : files.kind === "unavailable" ? (
					<NotAvailable />
				) : filtered && loading ? (
					<Text>{t("loading")}</Text>
				) : filtered && !threads.items.length ? (
					<Text className={styles.hint}>{t("noThreadedFiles")}</Text>
				) : (
					<FileTree.Root<Node>
						className={styles.browseTree}
						aria-label={folder}
						items={filtered ? threads.items : normal.items}
						currentId={current ?? null}
						expanded={shown}
						onExpandedChange={(next) => {
							cancelLookup();
							if (!filtered) return onExpanded(next);
							const open = new Set(next);
							onCollapsed(new Set(threads.folders.filter((path) => !open.has(path))));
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
	const { t } = useMessages(messages);
	const action = useAction(calls);
	return (
		<FileTree.Item
			render={<button type="button" disabled={action.pending} />}
			onClick={() => void action.run((ctx) => calls.more({}, ctx))}
		>
			<FileTree.ItemLabel>{action.error ?? t(action.pending ? "loading" : "showMore")}</FileTree.ItemLabel>
		</FileTree.Item>
	);
}
