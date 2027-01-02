import { Button, Checkbox, FileTree, IconButton, Tabs } from "@earendil-works/elanor-react";
import { appendedPath } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	createPortal,
	SheetFrame,
	SearchField,
	CheckIcon,
	useSheet,
	FolderIcon,
	CloseIcon,
	LayersIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	RefreshIcon,
	SearchIcon,
	ErrorLine,
	PickerShell,
	TitleRow,
	plugin,
	usePageSlot,
	type PlainAccess,
	useAction,
	useComponent,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { Controls } from "./mode.tsx";
import layout from "./mode.module.css";
import { Candidates, ordered, repoParts } from "../../review-sdk/repo-tree.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	FileIndex,
	ReviewThreads,
	SnapshotViewer,
	type SnapshotProps,
	type GitBadgeProps,
	type ModeProps,
} from "../../review-sdk/contract.web.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { useTurnEnds } from "../../review-sdk/turns.ts";
import { Filters, states, statuses } from "./filters.tsx";
import { expand } from "../../review-sdk/diff-context.ts";
import { pagePatch } from "./lines.ts";
import { comparisonPreference } from "./plugin.ts";
import { messages } from "./messages.ts";
import {
	isCommit,
	Latest,
	type Comparison,
	type LatestList,
	type LatestView,
	type ReviewCursor,
	REVIEW_EXPANSIONS_MAX,
	REVIEW_WARNING_BYTES,
	REVIEW_BYTES_MAX,
	type LatestRow,
} from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";

type At = { machine: GitBadgeProps["machine"]; folder: string };
type Opened = { row: LatestRow; preview: LatestView; cursor: ReviewCursor };
// Explorer remains a normal lazy file tree before review is enabled. No
// checkpoint records are created by browsing a folder.
export function TreeBadges({ session, machine, folder, conversation, children }: GitBadgeProps) {
	const { t } = useMessages(messages);
	const held = useHeld(Vcs, { session }, [] as const);
	const api = held.kind === "ready" ? held.held.plain : undefined;
	const turns = useTurnEnds(session, conversation);
	const key = useMemo(() => api && { api, at: { machine, folder }, turns }, [api, machine, folder, turns]);
	const listing = useLoad(key, async ({ api, at }, ctx) => {
		const found = await api.stack({ at }, ctx);
		if (found.kind !== "repository") return;
		const { stack } = found;
		const first = stack.revisions[0];
		const last = stack.revisions.at(-1);
		const range =
			stack.base && !stack.cut && first && last
				? { from: last.revision, to: first.revision }
				: first?.kind === "working"
					? { from: first.revision, to: first.revision }
					: undefined;
		if (!range) return;
		return { root: stack.root, ...(await api.files({ at, range }, ctx)) };
	});
	const data = listing.kind === "ready" && !listing.stale ? listing.value : undefined;
	const badges = useMemo(() => {
		if (!data) return;
		const map = new Map<string, string>();
		for (const file of data.files) map.set(appendedPath(data.root, file.path)!, t(file.status));
		for (const dir of data.folders)
			map.set(appendedPath(data.root, dir.path)!, t("statusCount", t("added"), dir.files));
		return map;
	}, [data, t]);
	return (
		<>
			{data?.cut && <small>{t("more")}</small>}
			{children(badges)}
		</>
	);
}

const changes = plugin("uesyn.changes");
type ReviewTabs = { paths: string[]; active?: string; reading: boolean };
const tabSlot = changes.pageSlot<ReviewTabs>("review-tabs", { initial: { paths: [], reading: false } });
const filterSlot = changes.pageSlot<{
	search: string;
	filters: LatestRow["state"][];
	git: LatestRow["status"][];
	threaded: boolean;
}>("review-filters", { initial: { search: "", filters: [], git: [], threaded: false } });
type Place = ModeProps & Controls & At;
export function Workspace(props: Place) {
	const [initial] = useState(props.resume.comparison);
	const preference = useHeld(MyPreferences, { key: comparisonPreference.name }, initial ? [] : ["current"]);
	const [comparison, choose] = useState<Comparison | undefined>(initial);
	const [missing, setMissing] = useState(false);
	const action = useAction();
	const { t } = useMessages(messages);
	// Only a fresh start needs the preference. A change in another tab must not
	// replace a frozen diff or destroy a comment editor in this workspace.
	useEffect(() => {
		if (!comparison && preference.kind === "ready" && "current" in preference.held.data)
			choose(readPreferenceValue(comparisonPreference, preference.held.data.current));
	}, [preference, comparison]);
	if (!comparison) {
		if (preference.kind === "failed") return <ErrorLine text={preference.error} />;
		if (preference.kind === "unavailable") return <ErrorLine text={t("unavailable")} />;
		return <span role="status">{t("loading")}</span>;
	}
	function fallback() {
		setMissing(true);
		choose("latest");
	}
	async function select(next: Comparison) {
		if (props.editing || action.pending || next === comparison || preference.kind !== "ready") return;
		setMissing(false);
		if (isCommit(next)) return choose(next);
		const result = await action.run((ctx) =>
			preference.held.plain.set({ version: comparisonPreference.version, value: next }, ctx),
		);
		if (result.kind === "done") choose(next);
	}
	return (
		<>
			{action.error && <ErrorLine text={action.error} />}
			{missing && <small role="status">{t("missingCommit")}</small>}
			<ComparisonView
				{...props}
				key={comparison}
				fallback={initial === comparison ? fallback : undefined}
				comparison={comparison}
				select={select}
				switching={action.pending}
			/>
		</>
	);
}

type Selection = { fallback?: () => void; comparison: Comparison; select: (next: Comparison) => void; switching: boolean };
function ComparisonView(props: Place & Selection) {
	const { session, conversation, folder, machine } = props;
	const { t } = useMessages(messages);
	const threads = useComponent(FileIndex);
	const held = useHeld(Latest, { session }, ["revision"] as const);
	const api = held.kind === "ready" ? held.held.plain : undefined;
	const revision = held.kind === "ready" ? held.held.data.revision : undefined;
	const turns = useTurnEnds(session, conversation);
	const [serial, setSerial] = useState(0);
	const reload = () => setSerial((n) => n + 1);
	const at = useMemo(() => ({ folder, machine }), [folder, machine]);
	const key = useMemo(() => api && { api, at, revision, turns, serial }, [api, at, revision, turns, serial]);
	const scan = useLoad(key, async ({ api, at }, ctx) => ({
		...(await api.scan({ at, comparison: props.comparison }, ctx)),
		checkedAt: Date.now(),
	}));
	// Only fall back after a successful history lookup, never on a transport error.
	const [last, remember] = useState<LatestList & { checkedAt: number }>();
	const history = useLoad(
		!last && scan.kind === "failed" && props.fallback && isCommit(props.comparison) ? api : undefined,
		(api, ctx) => api.history({ at }, ctx),
	);
	useEffect(() => {
		if (history.kind === "ready" && !history.stale && !props.editing &&
			!history.value.some((commit) => commit.id === props.comparison)) props.fallback?.();
	}, [history, props.comparison, props.fallback, props.editing]);
	// A HEAD advance must not unmount a draft tied to the previous diff.
	const pinned = !!props.editing && !!last && scan.kind === "ready" && last.epoch !== scan.value.epoch;
	useEffect(() => {
		if (!pinned && scan.kind === "ready" && !scan.stale) remember(scan.value);
	}, [scan, pinned]);
	const data = scan.kind === "ready" && !pinned ? scan.value : last;
	if (held.kind === "failed") return <ErrorLine text={held.error} />;
	if (held.kind === "unavailable") return <ErrorLine text={t("denied")} />;
	const Index = threads;
	const panel = (counts?: ReadonlyMap<string, number>, error?: string) => (
		<>
			{error && <ErrorLine text={error} />}
			{api && data && (
				<Queue
					origin={props}
					session={session}
					key={data.epoch}
					at={at}
					api={api}
					data={data}
					counts={counts}
					reload={reload}
					failed={scan.kind === "failed"}
					busy={pinned || props.switching || scan.kind !== "ready" || scan.stale}
				/>
			)}
		</>
	);
	return (
		<div className={styles.pane} data-review-workspace="">
			{scan.kind === "failed" ? (
				<>
					<ErrorLine text={scan.error} />
					{!data && api && <ComparisonPicker origin={props} api={api} at={at} />}
					<Button density="compact" onClick={reload}>
						{t("refresh")}
					</Button>
				</>
			) : null}
			{!data ? (
				scan.kind !== "failed" && <span role="status">{t("loading")}</span>
			) : Index ? (
				<Index session={session} machine={machine} folder={data.root}>
					{panel}
				</Index>
			) : (
				panel()
			)}
		</div>
	);
}

type PickerProps = { origin: Place & Selection; api: PlainAccess<typeof Latest>; at: At };
function ComparisonPicker(props: PickerProps) {
	const { t } = useMessages(messages);
	const { origin } = props;
	const target = origin.comparison;
	return (
		<PickerShell
			title={t("compare")}
			trigger={
				<Button
					hierarchy="tertiary"
					density="compact"
					data-review-target={target}
					aria-haspopup="dialog"
					disabled={origin.switching || origin.editing > 0}
				>
					{isCommit(target) ? target.slice(0, 8) : target === "staged" ? t("staged") : t("latest")} ▾
				</Button>
			}
		>
			{(close) => <TargetList {...props} close={close} />}
		</PickerShell>
	);
}
function TargetList({ origin, api, at, close }: PickerProps & { close: () => void }) {
	const { t } = useMessages(messages);
	const history = useLoad(at, (at, ctx) => api.history({ at }, ctx));
	const [term, search] = useState("");
	const query = term.trim().toLowerCase();
	const commits = history.kind === "ready" ? history.value : [];
	const matches = commits.filter((c) => c.id.includes(query) || c.title.toLowerCase().includes(query));
	function select(target: Comparison) {
		close();
		origin.select(target);
	}
	return (
		<div className={styles.picker} data-review-picker="">
			<SearchField placeholder={t("commitSearch")} clearLabel={t("clearSearch")} value={term} onChange={search} />
			<div className={styles.commits} key={query}>
				{!query &&
					(["latest", "staged"] as const).map((choice) => (
						<Button
							key={choice}
							className={styles.commit}
							hierarchy="tertiary"
							data-review-choice={choice}
							aria-current={
								choice === origin.comparison || (choice === "latest" && origin.comparison === "tracked") || undefined
							}
							onClick={() => select(choice)}
						>
							<span className={styles.commitText}>
								{t(choice)}
								<span className={styles.meta}>{t(choice === "latest" ? "worktree" : "indexOnly")}</span>
							</span>
						</Button>
					))}
				{history.kind === "loading" && <span role="status">{t("loading")}</span>}
				{history.kind === "failed" && <ErrorLine text={history.error} />}
				{history.kind === "ready" && (
					<div className={styles.pickerStatus} role="status">
						{matches.length ? t("commitCount", matches.length) : t("noCommits")}
					</div>
				)}
				{matches.map(({ id, title }) => (
					<Button
						hierarchy="tertiary"
						className={styles.commit}
						key={id}
						aria-current={id === origin.comparison || undefined}
						data-review-commit={id}
						onClick={() => select(id)}
					>
						<span className={styles.commitText}>
							<span dir="auto">{title || t("untitled")}</span>
							<span className={styles.meta}>
								<code>{id.slice(0, 8)}</code>
								{id === commits[0]?.id && <span>{t("head")}</span>}
								{id === origin.comparison && (
									<span className={styles.current}>
										<CheckIcon />
										{t("selectedTarget")}
									</span>
								)}
							</span>
						</span>
					</Button>
				))}
			</div>
		</div>
	);
}

type Shared = {
	origin: Place & Selection;
	session: GitBadgeProps["session"];
	at: At;
	api: PlainAccess<typeof Latest>;
	data: LatestList & { checkedAt: number };
	counts?: ReadonlyMap<string, number>;
	reload: () => void;
	busy: boolean;
	failed: boolean;
};
function Queue(props: Shared) {
	const { origin, session, api, at, data, busy, failed, reload, counts } = props;
	const { t, locale } = useMessages(messages);
	const checkedAt = new Date(data.checkedAt).toLocaleTimeString(locale);

	const Threads = useComponent(ReviewThreads);
	const versions = useMemo(() => new Map(data.rows.map((r) => [r.path, r.stamp])), [data.rows]);

	const scope = JSON.stringify([origin.scope, data.epoch, origin.comparison]);
	const [options, save] = usePageSlot(filterSlot, scope);
	const { search, filters, git, threaded } = options;
	const [tabs, setTabs] = usePageSlot(tabSlot, scope);
	const menu = useSheet();
	const { paths, active: selected, reading } = tabs;
	const [gone, setGone] = useState(false);
	// Reconcile only on entry. A later scan must not evict a frozen viewer or draft.
	const entering = useRef(true);
	useEffect(() => {
		if (!entering.current || busy || failed) return;
		entering.current = false;
		if (data.partial) return;
		const kept = paths.filter((path) => versions.has(path));
		if (kept.length === paths.length) return;
		if (selected && !versions.has(selected)) {
			setGone(true);
			setTabs({ paths: kept, reading: false });
		} else setTabs({ ...tabs, paths: kept });
	}, [busy, failed, data.partial, paths, versions, selected, tabs, setTabs]);
	const active = !!selected || isCommit(origin.comparison) || !!search || !!filters.length || !!git.length || threaded;
	useEffect(() => {
		origin.remember({ comparison: origin.comparison, active });
	}, [origin.remember, origin.comparison, active]);
	const selectedTab = useRef<HTMLDivElement>(null);
	useEffect(() => {
		selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [selected]);
	function activate(path: string) {
		setGone(false);
		setTabs((old) => ({
			paths: old.paths.includes(path) ? old.paths : [...old.paths, path],
			active: path,
			reading: true,
		}));
		if (menu.isOpen("tabs")) menu.close();
	}
	function close(path: string) {
		setTabs((old) => {
			const paths = old.paths.filter((p) => p !== path);
			return {
				paths,
				active: old.active === path ? paths.at(-1) : old.active,
				reading: old.reading && paths.length > 0,
			};
		});
		if (paths.length === 1 && menu.isOpen("tabs")) menu.close();
	}
	function back() {
		setTabs((old) => ({ ...old, reading: false }));
	}
	// Filtering can unmount a row mid-undo. Keep its lock and any refusal in
	// the queue, but allow unrelated paths to proceed independently.
	const undo = useAction(api);
	const inFlight = useRef(new Set<string>());
	const [undoing, setUndoing] = useState(() => new Set<string>());
	function open(row: LatestRow) {
		if (!inFlight.current.has(row.path)) activate(row.path);
	}
	async function mark(row: LatestRow) {
		if (row.state !== "reviewed") return open(row);
		const { path, generation: expected } = row;
		const pending = inFlight.current;
		if (pending.has(path)) return;
		pending.add(path);
		setUndoing(new Set(pending));
		const result = await undo.overlap((ctx) =>
			api.undo({ at, comparison: origin.comparison, epoch: data.epoch, path, expected }, ctx),
		);
		pending.delete(path);
		setUndoing(new Set(pending));
		if (result.kind === "failed") reload();
	}
	const [refine, setRefine] = useState(false);
	const refined = !!(search || threaded || git.length);
	const { base, root } = data;
	const comments = useCallback((path: string) => counts?.get(appendedPath(root, path)!) ?? 0, [counts, root]);
	const groups = new Map<LatestRow["state"], number>(),
		kinds = new Map<LatestRow["status"], number>();
	for (const r of data.rows) {
		groups.set(r.state, (groups.get(r.state) ?? 0) + 1);
		kinds.set(r.status, (kinds.get(r.status) ?? 0) + 1);
	}
	const done = groups.get("reviewed") ?? 0;
	groups.set("new", (groups.get("new") ?? 0) + (groups.get("again") ?? 0));
	const sequence = useMemo(() => ordered(data.rows), [data.rows]);
	const query = search.trim().toLowerCase();
	const rows = useMemo(
		() =>
			sequence.filter(
				(r) =>
					(!filters.length || filters.includes(r.state) || (r.state === "again" && filters.includes("new"))) &&
					(!git.length || git.includes(r.status)) &&
					(!threaded || comments(r.path)) &&
					r.path.toLowerCase().includes(query),
			),
		[sequence, filters, git, threaded, comments, query],
	);
	const statesByPath = useMemo(() => new Map(data.rows.map((row) => [row.path, row.state])), [data.rows]);
	const tabList = (mobile: boolean) =>
		paths.map((path) => {
			const state = statesByPath.get(path);
			const active = path === selected;
			const label = (
				<span className={layout.tabText}>
					{state === "reviewed" ? "✓ " : state === "again" ? "● " : ""}
					{mobile ? path : repoParts(path).at(-1)}
				</span>
			);
			return (
				<div key={path} ref={!mobile && active ? selectedTab : undefined} className={layout.tab} data-active={active}>
					{mobile ? (
						<Button
							density="compact"
							hierarchy="tertiary"
							title={path}
							data-review-tab={path}
							aria-pressed={active}
							onClick={() => activate(path)}
						>
							{label}
						</Button>
					) : (
						<Tabs.Tab value={path} title={path} aria-label={path} data-review-tab={path}>
							{label}
						</Tabs.Tab>
					)}
					<IconButton
						data-review-dismiss={path}
						aria-label={t("closeTab", path)}
						disabled={origin.editing > 0}
						onClick={() => close(path)}
					>
						<CloseIcon />
					</IconButton>
				</div>
			);
		});
	return (
		<>
			{gone && <small role="status">{t("gone")}</small>}
			{failed && <small role="alert">{t("offline", checkedAt)}</small>}
			{undo.error && <ErrorLine text={undo.error} />}
			{data.partial && <small role="alert">{t("more")}</small>}
			{origin.bar &&
				createPortal(
					<>
						<div className={styles.range}>
							<ComparisonPicker origin={origin} at={at} api={api} />
						</div>
						<span className={layout.space} />
						{Threads && (
							<Threads
								session={session}
								machine={at.machine}
								root={root}
								base={base}
								partial={data.partial || busy}
								versions={versions}
								openFile={activate}
								pin={origin.pin}
							/>
						)}
						<div className={layout.switch}>
							<Button
								density="compact"
								hierarchy="tertiary"
								iconStart={<LayersIcon />}
								data-review-tabs=""
								aria-label={t("opened")}
								disabled={!paths.length}
								onClick={() => menu.open("tabs")}
							>
								{paths.length}
							</Button>
						</div>
					</>,
					origin.bar,
				)}
			{menu.isOpen("tabs") && (
				<SheetFrame title={t("opened")} onClose={menu.close}>
					<div data-review-menu="" className={layout.menu}>
						{tabList(true)}
					</div>
				</SheetFrame>
			)}
			<div className={layout.split} data-reading={reading && !!selected}>
				<div className={layout.sidebar}>
					<div className={styles.navigator} data-review-tree="">
						<div className={styles.summary}>
							<TitleRow
								level={2}
								name={t("tree")}
								line={
									<span role="status">
										{!busy && !data.partial && done === data.rows.length && done > 0
											? t("complete")
											: t("progress", done, data.rows.length)}
									</span>
								}
								actions={
									<IconButton
										aria-label={t("refresh")}
										title={t("refreshAt", checkedAt)}
										data-review-refresh=""
										disabled={busy && !failed}
										onClick={reload}
									>
										<RefreshIcon />
									</IconButton>
								}
							/>
						</div>
						<progress
							className={styles.progress}
							aria-label={t("progress", done, data.rows.length)}
							value={done}
							max={data.rows.length || 1}
						/>
						{(origin.comparison === "latest" || origin.comparison === "tracked") && (
							<label>
								<Checkbox.Root
									data-review-include-untracked=""
									disabled={!!origin.editing || busy}
									checked={origin.comparison === "latest"}
									onCheckedChange={(v) => origin.select(v ? "latest" : "tracked")}
								>
									<Checkbox.Indicator />
								</Checkbox.Root>{" "}
								{t("includeUntracked")}
							</label>
						)}
						{!data.rows.length ? (
							<p>{t("emptyRange")}</p>
						) : (
							<>
								<div className={styles.tools}>
									<Filters
										items={states}
										counts={groups}
										total={data.rows.length}
										selected={filters}
										select={(filters) => save((prev) => ({ ...prev, filters }))}
										review
									/>
									<IconButton
										data-review-refine=""
										aria-label={t("refine")}
										title={t("refine")}
										aria-expanded={refine}
										onClick={() => setRefine(!refine)}
									>
										<SearchIcon />
									</IconButton>
								</div>
								{refine && (
									<div className={styles.refine}>
										<SearchField
											autoFocus={false}
											clearLabel={t("clearSearch")}
											placeholder={t("search")}
											value={search}
											onChange={(search) => save((prev) => ({ ...prev, search }))}
										/>
										<small>{t("filterStatus")}</small>
										<Filters
											items={statuses}
											counts={kinds}
											total={data.rows.length}
											selected={git}
											select={(git) => save((prev) => ({ ...prev, git }))}
										/>
										{counts && (
											<label>
												<Checkbox.Root
													checked={threaded}
													onCheckedChange={(v) => save((prev) => ({ ...prev, threaded: !!v }))}
												>
													<Checkbox.Indicator />
												</Checkbox.Root>{" "}
												{t("threads")}
											</label>
										)}
									</div>
								)}
								{refined && (
									<Button
										density="compact"
										hierarchy="tertiary"
										onClick={() => save((prev) => ({ ...prev, search: "", git: [], threaded: false }))}
									>
										{t("resetSearch", rows.length)}
									</Button>
								)}
								{!rows.length && <p>{t("noMatches")}</p>}
								<Candidates rows={rows} label={t("tree")} current={selected}>
									{(row, name) => (
										<ReviewItem
											key={row.path}
											disabled={busy || !row.stamp || undoing.has(row.path)}
											mark={mark}
											row={row}
											name={name}
											count={comments(row.path)}
											open={open}
										/>
									)}
								</Candidates>
							</>
						)}
					</div>
				</div>
				<Tabs.Root
					className={layout.deck}
					value={selected ?? null}
					onValueChange={(value) => {
						if (typeof value === "string") activate(value);
					}}
				>
					{paths.length > 0 && (
						<div className={layout.tabs}>
							<Tabs.List aria-label={t("opened")}>
								{tabList(false)}
								<Tabs.Indicator />
							</Tabs.List>
						</div>
					)}
					{!selected && <span className={layout.empty}>{t("selectFile")}</span>}
					{paths.map((path) => (
						<Tabs.Panel
							keepMounted
							value={path}
							key={path}

							className={layout.document}
							data-resource={path === selected ? "review" : undefined}
						>
							<Document
								{...props}
								undoing={undoing}
								resumeKey={JSON.stringify([scope, path])}
								shown={path === selected}
								path={path}
								rows={rows}
								sequence={sequence}
								open={open}
								back={back}
							/>
						</Tabs.Panel>
					))}
				</Tabs.Root>
			</div>
		</>
	);
}
function ReviewItem({
	disabled,
	mark,
	row,
	name,
	count,
	open,
}: {
	disabled: boolean;
	mark: (row: LatestRow) => void;
	row: LatestRow;
	name: string;
	count: number;
	open: (row: LatestRow) => void;
}) {
	const { t } = useMessages(messages);
	const reviewed = row.state === "reviewed";
	return (
		<FileTree.Item
			data-review-state={row.state}
			data-review-path={row.path}
			aria-disabled={disabled}
			onKeyDown={(ev) => {
				if (
					ev.target !== ev.currentTarget ||
					ev.altKey ||
					ev.ctrlKey ||
					ev.metaKey ||
					(ev.key !== "Enter" && ev.key !== " ")
				)
					return;
				ev.preventDefault();
				if (!disabled) open(row);
			}}
			onClick={() => {
				if (!disabled) open(row);
			}}
		>
			<FileTree.ItemIcon />
			<FileTree.ItemLabel>{name}</FileTree.ItemLabel>
			<small title={t(row.status)} data-git-status={row.status}>
				{row.status[0].toUpperCase()}
			</small>
			{count > 0 && <small>{t("statusCount", t("threads"), count)}</small>}
			{(row.state === "again" || row.state === "unknown") && (
				<small className={styles.warning}>● {row.overLimit ? t("overLimit", REVIEW_BYTES_MAX / 1048576) : t(row.state)}</small>
			)}
			<Checkbox.Root
				data-review-check={row.path}
				checked={reviewed}
				disabled={disabled}
				aria-label={t(reviewed ? "undoFile" : "openFile", row.path)}
				onClick={(ev) => ev.stopPropagation()}
				onKeyDown={(ev) => ev.stopPropagation()}
				onCheckedChange={() => mark(row)}
			>
				<Checkbox.Indicator />
			</Checkbox.Root>
		</FileTree.Item>
	);
}

function Document({
	undoing,
	resumeKey,
	shown,
	origin,
	session,
	at,
	api,
	data,
	busy,
	failed,
	reload,
	path,
	rows,
	sequence,
	open,
	back,
}: Shared & {
	undoing: ReadonlySet<string>;
	resumeKey: string;
	shown: boolean;
	path: string;
	rows: LatestRow[];
	sequence: LatestRow[];
	open: (r: LatestRow) => void;
	back: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(api);
	const Snapshot = useComponent(SnapshotViewer);
	const [view] = useState(() => crypto.randomUUID());
	const [editors, setEditors] = useState(0);
	const blocked = busy || action.pending || editors > 0;
	const { root, base, epoch } = data;
	const target = (row: LatestRow) => ({
		at,
		comparison: origin.comparison,
		epoch,
		path: row.path,
		expected: row.generation,
	});
	const current = data.rows.find((row) => row.path === path);
	const index = current ? rows.indexOf(current) : -1;
	// Keep the displayed row as a navigation anchor even when marking it
	// removes it from the filtered list. Never advance on confirmation.
	const visible = new Set(rows);
	const navigation = current && index < 0 ? sequence.filter((row) => row === current || visible.has(row)) : rows;
	const position = current ? navigation.indexOf(current) : -1;
	const previous = position > 0 ? navigation[position - 1] : undefined;
	const next = position >= 0 ? navigation[position + 1] : undefined;
	// Opening a Viewer freezes one snapshot. Background scans may update the
	// banner but must not remount a thread editor or substitute unseen text.
	const [request, reopen] = useState<{
		view: string; expected?: number; cursor?: ReviewCursor; stamp?: string;
	}>({ view });
	const [approved, approve] = useState<string>();
	const [jump, setJump] = useState("");
	// Tab-local and bounded. Even a hit requires a freshly authorized ticket.
	const cache = useRef(new Map<string, LatestView>());
	const trail = useRef<ReviewCursor[]>([]);
	// Restoring a tab strip must not fan out reads for every inactive tab.
	const [visited, visit] = useState(shown);
	useEffect(() => {
		if (shown) visit(true);
	}, [shown]);
	const snapshot = useLoad(visited || shown ? request : undefined, async ({ view, expected, cursor = { line: 1, column: 0, context: [] }, stamp }, ctx): Promise<Opened> => {
		if (!current?.stamp) throw Error(t("expired"));
		// Undo commits its generation before the listing subscription catches up.
		// Open only that successor, never silently accept another concurrent mark.
		const row = expected === undefined ? current : { ...current, generation: expected };
		const key = JSON.stringify([epoch, origin.comparison, path, cursor]);
		const saved = cache.current.get(key);
		let preview = await api.open({ ...target(row), view, cursor, ifNoneMatch: saved?.etag }, ctx);
		if (stamp && stamp !== preview.stamp) throw Error(t("expired"));
		if (preview.unchanged) {
			if (!saved || preview.etag !== saved.etag) throw Error(t("expired"));
			preview = { ...preview, before: saved.before, current: saved.current };
		}
		cache.current.delete(key);
		if (cache.current.size >= 8) cache.current.delete(cache.current.keys().next().value!);
		cache.current.set(key, preview);
		if (!stamp) trail.current = [];
		return { row, preview, cursor };
	});
	const opened = snapshot.kind === "ready" ? snapshot.value : undefined;
	const [confirmed, accept] = useState<string>();
	const stale =
		!!opened &&
		(!current ||
			current.stamp !== opened.preview.stamp ||
			current.generation !== opened.row.generation + Number(confirmed === opened.preview.display));
	const locked = blocked || undoing.has(path) || snapshot.kind !== "ready" || snapshot.stale;
	async function mark(row: LatestRow) {
		if (blocked) return;
		if (!opened || locked || stale) return;
		const undo = row.state === "reviewed";
		const result = await action.run((ctx) =>
			undo ? api.undo(target(row), ctx) : api.confirm({ ...target(row), display: opened!.preview.display }, ctx),
		);
		if (result.kind !== "done") {
			reload();
			return;
		}
		if (undo) {
			reopen({ view, expected: row.generation + 1 });
			return;
		}
		accept(opened!.preview.display);
	}
	const warn = opened && opened.preview.size > REVIEW_WARNING_BYTES && approved !== opened.preview.stamp;
	const paged = opened && (opened.preview.next || opened.cursor.line > 1 || opened.cursor.column > 0);
	function go(cursor: ReviewCursor, previous = false) {
		if (!opened || locked || stale) return;
		if (!previous) trail.current.push(opened.cursor);
		setJump("");
		reopen({ view, cursor, stamp: opened.preview.stamp });
	}
	const patch = useMemo(() => {
		if (!opened || warn) return;
		const { stamp } = opened.preview;
		const { patch, additions, deletions } = pagePatch(opened.preview);
		const path = opened.row.path;
		return {
			patch,
			resource: {
				kind: "diff" as const,
				root,
				machine: at.machine,
				path,
				reviewFolder: at.folder,
				range: { from: base, to: stamp },
				file: {
					path,
					status: opened.row.status === "untracked" ? ("added" as const) : opened.row.status,
					binary: false,
					additions,
					deletions,
				},
			},
		};
	}, [opened, at, base, root, warn]);
	function contextControls(doc: Opened): SnapshotProps["context"] {
		const { cursor, preview } = doc;
		const entries = cursor.context;
		const expansionLimit = (entries?.length ?? 0) >= REVIEW_EXPANSIONS_MAX;
		if (entries && !entries.length && !preview.gaps.length) return;
		return {
			whole: !entries,
			busy: snapshot.kind === "ready" && snapshot.stale,
			disabled: locked || stale,
			expansionLimit,
			toggle() {
				if (locked || stale) return;
				trail.current = [];
				setJump("");
				reopen({ view, stamp: preview.stamp, cursor: { line: 1, column: 0, context: entries ? undefined : [] } });
			},
			reveal(gap, direction) {
				if (!entries || locked || stale || expansionLimit) return;
				const amounts = expand(new Map(entries.map((e) => [e.id, e])), gap, direction);
				const context = Array.from(amounts, ([id, { up, down }]) => ({ id, up, down }));
				reopen({ view, stamp: preview.stamp, cursor: { ...cursor, context } });
			},
		};
	}
	const mode = (v: LatestView["current"]) =>
		t(v.kind === "deleted" ? "absent" : v.executable ? "executable" : "regular");
	return (
		<>
			{action.error && <ErrorLine text={action.error} />}
			<div className={styles.viewer}>
				{snapshot.kind === "failed" && (
					<>
						<ErrorLine text={snapshot.error} />
						<Button density="compact" onClick={back}>
							{t("back")}
						</Button>
						<Button density="compact" disabled={undoing.has(path)} onClick={() => reopen({ view })}>
							{t("reopen")}
						</Button>
					</>
				)}
				{opened && warn && (
					<div role="status">
						<p>{t("largeFile", Math.ceil(opened.preview.size / 1048576))}</p>
						<Button density="compact" data-review-show-page="" disabled={locked} onClick={() => approve(opened.preview.stamp)}>{t("showPage")}</Button>
						<Button density="compact" onClick={back}>{t("back")}</Button>
					</div>
				)}
				{opened && patch ? (
					<>
						<div className={styles.heading} data-review-heading="">
							<strong title={opened.row.path} dir="auto">
								{opened.row.path}
							</strong>
							<span className={styles.plus}>+{patch.resource.file.additions}</span>
							<span className={styles.minus}>−{patch.resource.file.deletions}</span>
							<IconButton
								aria-label={t("refresh")}
								title={t("refresh")}
								data-review-recheck=""
								disabled={busy && !failed}
								onClick={reload}
							>
								<RefreshIcon />
							</IconButton>
						</div>
						{mode(opened.preview.before) !== mode(opened.preview.current) && (
							<small>{t("modes", mode(opened.preview.before), mode(opened.preview.current))}</small>
						)}
						{stale ? (
							<div role="alert" data-review-stale="">
								{t("staleView")}{" "}
								{current?.stamp && (
									<Button density="compact" disabled={blocked || undoing.has(path)} onClick={() => reopen({ view })}>
										{t("reopen")}
									</Button>
								)}
							</div>
						) : (
							current && index < 0 && <small>{t("outOfFilter")}</small>
						)}
						{paged && (
							<div className={styles.range} data-review-pages="">
								<small>{t("pageInfo", opened.cursor.line, opened.preview.total)}</small>
								{(opened.cursor.column > 0 || opened.preview.next?.column) ? <small>{t("fragment")}</small> : null}
								<Button density="compact" data-review-prev-page="" disabled={locked || stale || !trail.current.length}
									onClick={() => go(trail.current.pop()!, true)}>{t("previousPage")}</Button>
								<Button density="compact" data-review-next-page="" disabled={locked || stale || !opened.preview.next}
									onClick={() => go({ ...opened.preview.next!, context: opened.cursor.context })}>{t("nextPage")}</Button>
								<SearchField autoFocus={false} clearLabel={t("clearSearch")} placeholder={t("lineNumber")} value={jump} onChange={setJump} />
								<Button density="compact" disabled={locked || stale || !/^[1-9]\d*$/.test(jump) || Number(jump) > opened.preview.total}
									onClick={() => go({ line: Number(jump), column: 0 })}>{t("goLine")}</Button>
							</div>
						)}
						{Snapshot && (
							<Snapshot
								key={JSON.stringify([opened.preview.stamp, opened.cursor.line, opened.cursor.column, !!opened.cursor.context])}
								context={contextControls(opened)}
								resumeKey={resumeKey}
								{...patch}
								session={session}
								pin={() => {
									setEditors((n) => n + 1);
									const release = origin.pin();
									return () => {
										release();
										setEditors((n) => n - 1);
									};
								}}
							/>
						)}
						<div className={styles.footer} data-review-footer="">
							<div className={styles.step}>
								<div className={layout.switch}>
									<Button
										density="compact"
										hierarchy="tertiary"
										iconStart={<FolderIcon />}
										data-review-back=""
										aria-label={t("back")}
										disabled={action.pending}
										onClick={back}
									>
										{t("tree")}
									</Button>
								</div>
								<IconButton
									aria-label={t("prevFile")}
									disabled={blocked || !previous?.stamp || undoing.has(previous.path)}
									onClick={() => previous && open(previous)}
								>
									<ChevronLeftIcon />
								</IconButton>
								{index >= 0 && (
									<span>
										{index + 1} / {rows.length}
									</span>
								)}
								<IconButton
									aria-label={t("nextFile")}
									disabled={blocked || !next?.stamp || undoing.has(next.path)}
									onClick={() => next && open(next)}
								>
									<ChevronRightIcon />
								</IconButton>
							</div>
							<Button
								density="compact"
								hierarchy={current?.state === "reviewed" ? "tertiary" : "primary"}
								data-review-confirm=""
								disabled={locked || stale}
								onClick={() => current && void mark(current)}
							>
								{t(current?.state === "reviewed" ? "undo" : "confirm")}
							</Button>
						</div>
					</>
				) : (
					snapshot.kind === "loading" && <span role="status">{t("loading")}</span>
				)}
			</div>
		</>
	);
}
