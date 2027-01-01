import { Button, Checkbox, FileTree, IconButton, Tabs } from "@earendil-works/elanor-react";
import { appendedPath } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	ConfirmSheet,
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
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Controls } from "./mode.tsx";
import layout from "./mode.module.css";
import { Candidates, ordered, repoParts } from "../../review-sdk/repo-tree.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	FileIndex,
	ReviewThreads,
	SnapshotViewer,
	type GitBadgeProps,
	type ModeProps,
} from "../../review-sdk/contract.web.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { useTurnEnds } from "../../review-sdk/turns.ts";
import { Filters, states, statuses } from "./filters.tsx";
import { compareLines } from "./lines.ts";
import { comparisonPreference } from "./plugin.ts";
import { messages } from "./messages.ts";
import { Latest, type Comparison, type LatestList, type LatestView, type LatestRow } from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";

type At = { machine: GitBadgeProps["machine"]; folder: string };
type Opened = { row: LatestRow; preview: LatestView };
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
	const preference = useHeld(MyPreferences, { key: comparisonPreference.name }, ["current"] as const);
	const [comparison, choose] = useState<Comparison>();
	const action = useAction();
	const { t } = useMessages(messages);
	// Read the preference once per opening. A change in another tab must not
	// replace a frozen diff or destroy a comment editor in this workspace.
	useEffect(() => {
		if (preference.kind === "ready" && !comparison)
			choose(readPreferenceValue(comparisonPreference, preference.held.data.current));
	}, [preference, comparison]);
	if (!comparison) {
		if (preference.kind === "failed") return <ErrorLine text={preference.error} />;
		if (preference.kind === "unavailable") return <ErrorLine text={t("unavailable")} />;
		return <span role="status">{t("loading")}</span>;
	}
	async function select(next: Comparison) {
		if (props.editing || action.pending || next === comparison || preference.kind !== "ready") return;
		const result = await action.run((ctx) =>
			preference.held.plain.set({ version: comparisonPreference.version, value: next }, ctx),
		);
		if (result.kind === "done") choose(next);
	}
	return (
		<>
			{action.error && <ErrorLine text={action.error} />}
			<ComparisonView {...props} key={comparison} comparison={comparison} select={select} switching={action.pending} />
		</>
	);
}

type Selection = { comparison: Comparison; select: (next: Comparison) => void; switching: boolean };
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
	const [last, remember] = useState<LatestList & { checkedAt: number }>();
	useEffect(() => {
		if (scan.kind === "ready" && !scan.stale) remember(scan.value);
	}, [scan]);
	const data = scan.kind === "ready" ? scan.value : last;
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
					busy={props.switching || scan.kind !== "ready" || scan.stale}
				/>
			)}
		</>
	);
	return (
		<div className={styles.pane} data-review-workspace="">
			{scan.kind === "failed" ? (
				<>
					<ErrorLine text={scan.error} />
					{!data && <ComparisonPicker origin={props} />}
					<Button density="compact" onClick={reload}>
						{t("refresh")}
					</Button>
				</>
			) : null}
			{!data ? (
				scan.kind !== "failed" && <span role="status">{t("loading")}</span>
			) : Index ? (
				<Index session={session} machine={machine} folder={data.root} hidden>
					{panel}
				</Index>
			) : (
				panel()
			)}
		</div>
	);
}

function ComparisonPicker({ origin, blocked = false }: { origin: Place & Selection; blocked?: boolean }) {
	const { t } = useMessages(messages);
	return (
		<PickerShell
			title={t("compare")}
			trigger={
				<Button
					hierarchy="tertiary"
					density="compact"
					data-review-target={origin.comparison}
					aria-haspopup="dialog"
					disabled={origin.switching || origin.editing > 0 || blocked}
				>
					{t(origin.comparison)} ▾
				</Button>
			}
		>
			{(close) => (
				<div className={styles.commits}>
					{(["latest", "tracked", "staged"] as const).map((choice) => (
						<Button
							key={choice}
							className={styles.commit}
							hierarchy="tertiary"
							data-review-choice={choice}
							aria-current={choice === origin.comparison || undefined}
							onClick={() => {
								close();
								origin.select(choice);
							}}
						>
							{t(choice === "latest" ? "worktree" : choice === "tracked" ? "trackedOnly" : "indexOnly")}
						</Button>
					))}
				</div>
			)}
		</PickerShell>
	);
}

function BasePicker({
	comparison,
	api,
	at,
	data,
	blocked,
	close,
}: {
	api: PlainAccess<typeof Latest>;
	at: At;
	data: LatestList;
	blocked: boolean;
	comparison: Comparison;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const { base, epoch } = data;
	const history = useLoad(at, (at, ctx) => api.history({ at }, ctx));
	const action = useAction(api);
	const [term, search] = useState("");
	const [partial, setPartial] = useState(false);
	const [candidate, ask] = useState<{ id: string; count: number; title: string }>();
	const query = term.trim().toLowerCase();
	const commits = history.kind === "ready" ? history.value : [];
	const matches = commits.filter((c) => c.id.includes(query) || c.title.toLowerCase().includes(query));
	async function propose(id: string, title: string) {
		if (id === base) {
			close();
			return;
		}
		setPartial(false);
		const result = await action.run((ctx) => api.count({ at, comparison, epoch, base: id }, ctx));
		if (result.kind !== "done") return;
		if (result.value.partial) setPartial(true);
		else ask({ id, title, count: result.value.count });
	}
	return (
		<>
			<div className={styles.picker} data-review-picker="">
				<SearchField placeholder={t("commitSearch")} clearLabel={t("clearSearch")} value={term} onChange={search} />
				<div className={styles.pickerStatus}>
					<span>
						{t("currentBase")} <code>{base.slice(0, 8)}</code>
					</span>
					<span role="status">
						{action.pending ? t("counting") : history.kind === "ready" ? t("commitCount", matches.length) : null}
					</span>
				</div>
				{history.kind === "loading" && <span role="status">{t("loading")}</span>}
				{history.kind === "failed" && <ErrorLine text={history.error} />}
				{action.error && <ErrorLine text={action.error} />}
				{partial && <small role="alert">{t("more")}</small>}
				{history.kind === "ready" && !matches.length && <p>{t("noCommits")}</p>}
				<div className={styles.commits} key={query}>
					{matches.map(({ id, title }) => (
						<Button
							hierarchy="tertiary"
							className={styles.commit}
							key={id}
							aria-current={id === base ? "true" : undefined}
							data-review-commit={id}
							disabled={blocked || action.pending}
							onClick={() => void propose(id, title)}
						>
							<span className={styles.commitText}>
								<span dir="auto">{title || t("untitled")}</span>
								<span className={styles.meta}>
									<code>{id.slice(0, 8)}</code>
									{id === commits[0]?.id && <span>{t("head")}</span>}
									{id === base && (
										<span className={styles.current}>
											<CheckIcon />
											{t("currentBase")}
										</span>
									)}
								</span>
							</span>
						</Button>
					))}
				</div>
			</div>
			{candidate && (
				<ConfirmSheet
					title={t("choose")}
					text={t(
						"resetBase",
						candidate.title,
						base.slice(0, 8),
						candidate.id.slice(0, 8),
						data.rows.length,
						candidate.count,
					)}
					act={t("applyBase")}
					onClose={() => ask(undefined)}
					onConfirm={(ctx) => api.change({ at, comparison, epoch, base: candidate.id }, ctx)}
					data={{ "data-review-reset": "" }}
				/>
			)}
		</>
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
	const action = useAction(api);

	const Threads = useComponent(ReviewThreads);
	const versions = useMemo(() => new Map(data.rows.map((r) => [r.path, r.stamp])), [data.rows]);

	const side = useSessionSide();
	const scope = JSON.stringify([side?.area, session, origin.conversation, data.epoch, origin.comparison]);
	const [options, save] = usePageSlot(filterSlot, scope);
	const { search, filters, git, threaded } = options;
	const [tabs, setTabs] = usePageSlot(tabSlot, scope);
	const menu = useSheet();
	const { paths, active: selected, reading } = tabs;
	const selectedTab = useRef<HTMLDivElement>(null);
	useEffect(() => {
		selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [selected]);
	function activate(path: string) {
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
	function open(row: LatestRow) {
		activate(row.path);
	}
	const [refine, setRefine] = useState(false);
	const refined = !!(search || threaded || git.length);
	const blocked = busy || action.pending;
	const { epoch, base, root } = data;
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
	async function mark(row: LatestRow) {
		if (row.state !== "reviewed") {
			open(row);
			return;
		}
		const result = await action.run((ctx) =>
			api.undo({ at, comparison: origin.comparison, epoch, path: row.path, expected: row.generation }, ctx),
		);
		if (result.kind !== "done") reload();
	}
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
			{failed && <small role="alert">{t("offline", checkedAt)}</small>}
			{action.error && <ErrorLine text={action.error} />}
			{data.partial && <small role="alert">{t("more")}</small>}
			{origin.bar &&
				createPortal(
					<>
						<div className={styles.range}>
							<PickerShell
								title={t("choose")}
								trigger={
									<Button
										hierarchy="tertiary"
										density="compact"
										data-review-base=""
										aria-haspopup="dialog"
										disabled={blocked || origin.editing > 0}
									>
										<span className={layout.wide}>{t("base")}</span> {base.slice(0, 8)} ▾
									</Button>
								}
							>
								{(close) => (
									<BasePicker
										comparison={origin.comparison}
										api={api}
										at={at}
										data={data}
										blocked={blocked}
										close={close}
									/>
								)}
							</PickerShell>
							<span className={layout.wide}>→</span>
							<ComparisonPicker origin={origin} blocked={action.pending} />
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
									{(r, name) => {
										const disabled = blocked || !r.stamp;
										const count = comments(r.path);
										return (
											<FileTree.Item
												data-review-state={r.state}
												data-review-path={r.path}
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
													if (!disabled) open(r);
												}}
												onClick={() => {
													if (!disabled) open(r);
												}}
											>
												<FileTree.ItemIcon />
												<FileTree.ItemLabel>{name}</FileTree.ItemLabel>
												<small title={t(r.status)} data-git-status={r.status}>
													{r.status[0].toUpperCase()}
												</small>
												{count > 0 && <small>{t("statusCount", t("threads"), count)}</small>}
												{(r.state === "again" || r.state === "unknown") && (
													<small className={styles.warning}>● {t(r.state)}</small>
												)}
												<Checkbox.Root
													data-review-check={r.path}
													checked={r.state === "reviewed"}
													disabled={disabled}
													aria-label={t("toggle", r.path)}
													onClick={(ev) => ev.stopPropagation()}
													onKeyDown={(ev) => ev.stopPropagation()}
													onCheckedChange={() => void mark(r)}
												>
													<Checkbox.Indicator />
												</Checkbox.Root>
											</FileTree.Item>
										);
									}}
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
function Document({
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
	const [request, reopen] = useState<{ view: string; expected?: number }>({ view });
	// Restoring a tab strip must not fan out reads for every inactive tab.
	const [visited, visit] = useState(shown);
	useEffect(() => {
		if (shown) visit(true);
	}, [shown]);
	const snapshot = useLoad(visited || shown ? request : undefined, async ({ view, expected }, ctx): Promise<Opened> => {
		if (!current?.stamp) throw Error(t("expired"));
		// Undo commits its generation before the listing subscription catches up.
		// Open only that successor, never silently accept another concurrent mark.
		const row = expected === undefined ? current : { ...current, generation: expected };
		return { row, preview: await api.open({ ...target(row), view }, ctx) };
	});
	const opened = snapshot.kind === "ready" ? snapshot.value : undefined;
	const [confirmed, accept] = useState<string>();
	const stale =
		!!opened &&
		(!current ||
			current.stamp !== opened.preview.stamp ||
			current.generation !== opened.row.generation + Number(confirmed === opened.preview.display));
	const locked = blocked || snapshot.kind !== "ready" || snapshot.stale;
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
	const patch = useMemo(() => {
		if (!opened) return;
		const { before, current, stamp } = opened.preview;
		const lines = compareLines(before.kind === "file" ? before.text : "", current.kind === "file" ? current.text : "");
		const additions = lines.filter((l) => l.change === "add").length,
			deletions = lines.filter((l) => l.change === "remove").length;
		const text =
			`@@ -1,${lines.length - additions} +1,${lines.length - deletions} @@\n` +
			lines
				.map(
					(l) =>
						(l.change === "add" ? "+" : l.change === "remove" ? "-" : " ") +
						l.text +
						(l.text.endsWith("\n") ? "" : "\n\\ No newline at end of file\n"),
				)
				.join("");
		const path = opened.row.path;
		return {
			text,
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
	}, [opened, at, base, root]);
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
						<Button density="compact" onClick={() => reopen({ view })}>
							{t("reopen")}
						</Button>
					</>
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
									<Button density="compact" disabled={blocked} onClick={() => reopen({ view })}>
										{t("reopen")}
									</Button>
								)}
							</div>
						) : (
							current && index < 0 && <small>{t("outOfFilter")}</small>
						)}
						{Snapshot && (
							<Snapshot
								key={opened.preview.display}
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
									disabled={blocked || !previous?.stamp}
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
									disabled={blocked || !next?.stamp}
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
