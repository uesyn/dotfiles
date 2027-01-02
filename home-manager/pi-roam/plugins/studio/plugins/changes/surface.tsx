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
	CloseIcon,
	LayersIcon,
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
import { useEffect, useMemo, useRef, useState } from "react";
import { FileIndex, ReviewThreads, type GitBadgeProps, type ModeProps } from "../../review-sdk/contract.web.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { useTurnEnds } from "../../review-sdk/turns.ts";
import { Filters, matchesStage, stages, states, statuses, type StageFilter } from "./filters.tsx";
import { comparisonPreference } from "./plugin.ts";
import { messages } from "./messages.ts";
import {
	isCommit,
	Latest,
	type Comparison,
	type LatestList,
	REVIEW_BATCH_SIZE,
	REVIEW_BYTES_MAX,
	type LatestRow,
} from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";
import { ReviewDocument, type ReviewContext } from "./document.tsx";

type At = ReviewContext["at"];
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
type ReviewTabs = { paths: string[]; active?: string; reading: boolean; staged?: string[] };
const tabSlot = changes.pageSlot<ReviewTabs>("review-tabs", { initial: { paths: [], reading: false } });
const filterSlot = changes.pageSlot<{
	search: string;
	filters: LatestRow["state"][];
	git: LatestRow["status"][];
	stage?: StageFilter[];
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
					{isCommit(target) ? target.slice(0, 8) : target === "staged" ? t("stagedOnly") : t("latest")} ▾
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
								{t(choice === "staged" ? "stagedOnly" : "latest")}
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

type QueueProps = ReviewContext & {
	origin: Place & Selection;
	data: LatestList & { checkedAt: number };
	counts?: ReadonlyMap<string, number>;
};
function Queue(props: QueueProps) {
	const { origin, session, api, at, data, busy, failed, reload, counts } = props;
	const { t, locale } = useMessages(messages);
	const checkedAt = new Date(data.checkedAt).toLocaleTimeString(locale);

	const Threads = useComponent(ReviewThreads);
	const scope = JSON.stringify([origin.scope, data.epoch, origin.comparison]);
	const [options, save] = usePageSlot(filterSlot, scope);
	const { search, filters, git, stage, threaded } = options;
	const [tabs, setTabs] = usePageSlot(tabSlot, scope);
	// Tabs choose what to read, never what the tree counts or confirms.
	const versions = useMemo(() => new Map(data.rows.map((r) => [r.path, r.stamp])), [data.rows]);
	function comparison(row: LatestRow) {
		return row.stage === "indexOnly" ? "staged" : origin.comparison;
	}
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
		const staged = tabs.staged?.filter((path) => versions.has(path));
		if (selected && !versions.has(selected)) {
			setGone(true);
			setTabs({ paths: kept, staged, reading: false });
		} else setTabs({ ...tabs, staged, paths: kept });
	}, [busy, failed, data.partial, paths, versions, selected, tabs, setTabs]);
	const active = !!selected || isCommit(origin.comparison) || !!search || !!filters.length || !!git.length || !!stage?.length || threaded;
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
			...old,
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
				staged: old.staged?.filter((p) => p !== path),
				active: old.active === path ? paths.at(-1) : old.active,
				reading: old.reading && paths.length > 0,
			};
		});
		if (paths.length === 1 && menu.isOpen("tabs")) menu.close();
	}
	function back() {
		setTabs((old) => ({ ...old, reading: false }));
	}
	// Filtering can unmount a row mid-update. Keep its lock and any refusal in
	// the queue, but allow unrelated paths to proceed independently.
	const toggle = useAction(api);
	const inFlight = useRef(new Set<string>());
	const [updating, setUpdating] = useState(() => new Set<string>());
	function open(row: LatestRow) {
		if (!inFlight.current.has(row.path)) activate(row.path);
	}
	async function mark(row: LatestRow) {
		const { path, generation: expected, stamp } = row;
		if (!stamp || row.stage === "conflict") return;
		const target = { at, comparison: comparison(row), epoch: data.epoch, path, expected };
		const pending = inFlight.current;
		if (pending.has(path)) return;
		pending.add(path);
		setUpdating(new Set(pending));
		const result = await toggle.overlap((ctx) =>
			row.state === "reviewed" ? api.undo(target, ctx) : api.markListed({ ...target, stamp }, ctx),
		);
		pending.delete(path);
		setUpdating(new Set(pending));
		if (result.kind === "failed") reload();
	}
	const [refine, setRefine] = useState(false);
	const refined = !!(search || threaded || git.length || stage?.length);
	const { base, root } = data;
	const stageCounts = new Map<StageFilter, number>();
	const groups = new Map<LatestRow["state"], number>(),
		kinds = new Map<LatestRow["status"], number>();
	for (const r of data.rows) {
		for (const key of stages) {
			if (matchesStage(r, key)) stageCounts.set(key, (stageCounts.get(key) ?? 0) + 1);
		}
		groups.set(r.state, (groups.get(r.state) ?? 0) + 1);
		kinds.set(r.status, (kinds.get(r.status) ?? 0) + 1);
	}
	const done = groups.get("reviewed") ?? 0;
	const total = data.rows.length - (stageCounts.get("conflict") ?? 0);
	groups.set("new", (groups.get("new") ?? 0) + (groups.get("again") ?? 0));
	const sequence = useMemo(() => ordered(data.rows), [data.rows]);
	const query = search.trim().toLowerCase();
	const rows = useMemo(
		() =>
			sequence.filter(
				(r) =>
					(!filters.length || filters.includes(r.state) || (r.state === "again" && filters.includes("new"))) &&
					(!git.length || git.includes(r.status)) &&
					(!stage?.length || stage.some((key) => matchesStage(r, key))) &&
					(!threaded || counts?.has(appendedPath(root, r.path)!)) &&
					r.path.toLowerCase().includes(query),
			),
		[sequence, filters, git, stage, threaded, counts, root, query],
	);
	// Freeze both membership and versions when the sheet opens. Scans can
	// change the filtered list while the person is deciding or during a batch.
	const eligible = rows.flatMap((row) => {
		const { path, generation, stamp, state } = row;
		return row.stage !== "conflict" && stamp && (state === "new" || state === "again")
			? [{ comparison: comparison(row), file: { path, expected: generation, stamp } }]
			: [];
	});
	const [batch, setBatch] = useState<{
		items: typeof eligible;
		conflicts: number;
	}>();
	const [processed, setProcessed] = useState<number>();
	const [skipped, setSkipped] = useState(0);
	const byPath = useMemo(() => new Map(data.rows.map((row) => [row.path, row])), [data.rows]);
	const tabList = (mobile: boolean) =>
		paths.map((path) => {
			const state = byPath.get(path)?.state;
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
			{batch && (
				<ConfirmSheet
					data={{ "data-review-bulk-confirm": "" }}
					title={t("bulkTitle", batch.items.length)}
					text={t("bulkScope")}
					act={t("confirm")}
					danger={false}
					onClose={() => setBatch(undefined)}
					onConfirm={async (ctx) => {
						let marked = 0;
						setProcessed(0);
						try {
							let processed = 0;
							for (const comparison of new Set(batch.items.map((item) => item.comparison))) {
								const files = batch.items.filter((item) => item.comparison === comparison).map((item) => item.file);
								for (let i = 0; i < files.length; i += REVIEW_BATCH_SIZE) {
									ctx.abortSignal?.throwIfAborted();
									const rows = files.slice(i, i + REVIEW_BATCH_SIZE);
									marked += await api.markBatch({ at, comparison, epoch: data.epoch, rows }, ctx);
									processed += rows.length;
									setProcessed(processed);
								}
							}
							setSkipped(batch.items.length - marked);
						} catch (error) {
							reload();
							throw error;
						} finally {
							setProcessed(undefined);
						}
					}}
				>
					{origin.comparison !== "staged" && !isCommit(origin.comparison) && (
						<small>{t("bulkTargets", batch.items.filter((item) => item.comparison !== "staged").length,
							batch.items.filter((item) => item.comparison === "staged").length)}</small>
					)}
					{batch.conflicts > 0 && <div>{t("bulkConflicts", batch.conflicts)}</div>}
					{processed !== undefined && <span role="status">{t("bulkProgress", processed, batch.items.length)}</span>}
				</ConfirmSheet>
			)}
			{gone && <small role="status">{t("gone")}</small>}
			{failed && <small role="alert">{t("offline", checkedAt)}</small>}
			{toggle.error && <ErrorLine text={toggle.error} />}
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
										{!busy && !data.partial && !data.conflicts && done === total && done > 0
											? t("complete")
											: t("progress", done, total)}
									</span>
								}
								actions={
									<>
										<Button
											data-review-bulk=""
											density="compact"
											hierarchy="secondary"
											disabled={busy || updating.size > 0 || !eligible.length || !!batch}
											onClick={() => {
												setSkipped(0);
												setBatch({ items: eligible, conflicts: rows.filter((row) => row.stage === "conflict").length });
											}}
										>
											{t("bulk", eligible.length)}
										</Button>
										<IconButton
											aria-label={t("refresh")}
											title={t("refreshAt", checkedAt)}
											data-review-refresh=""
											disabled={busy && !failed}
											onClick={reload}
										>
											<RefreshIcon />
										</IconButton>
									</>
								}
							/>
						</div>
						{data.conflicts > 0 && <div role="status" className={styles.warning} data-review-conflicts="">
							{t("conflictCount", data.conflicts)}
						</div>}
						{skipped > 0 && <div role="status">{t("bulkSkipped", skipped)}</div>}
						<progress
							className={styles.progress}
							aria-label={t("progress", done, total)}
							value={done}
							max={total || 1}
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
										group="byReview"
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
										{(stageCounts.has("hasStaged") || stageCounts.has("conflict") || !!stage?.length) && (
											<>
												<small>{t("byStage")}</small>
												<Filters
													group="byStage"
													items={stages}
													counts={stageCounts}
													total={data.rows.length}
													selected={stage ?? []}
													select={(stage) => save((prev) => ({ ...prev, stage }))}
												/>
											</>
										)}
										{counts && (
											<label>
												<Checkbox.Root
													data-review-threaded=""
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
										onClick={() => save((prev) => ({ ...prev, search: "", git: [], stage: [], threaded: false }))}
									>
										{t("resetSearch", rows.length)}
									</Button>
								)}
								{!rows.length && <p>{t("noMatches")}</p>}
								<Candidates rows={rows} label={t("tree")} current={selected}>
									{(row, name) => (
										<ReviewItem
											key={row.path}
											disabled={busy || updating.has(row.path)}
											mark={mark}
											row={row}
											name={name}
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
					{paths.map((path) => {
						const row = byPath.get(path);
						const staged = !!tabs.staged?.includes(path);
						const target = staged && row?.index ? "staged" : row ? comparison(row) : origin.comparison;
						return (
							<Tabs.Panel
								keepMounted
								value={path}
								key={path}
								className={layout.document}
								data-resource={path === selected ? "review" : undefined}
							>
								<ReviewDocument
									{...props}
									key={String(staged)}
									origin={{ ...origin, comparison: target }}
									switchDiff={row?.index && !origin.editing ? () => setTabs((old) => ({
										...old,
										staged: staged ? old.staged?.filter((p) => p !== path) : [...(old.staged ?? []), path],
									})) : undefined}
									updating={updating}
									resumeKey={JSON.stringify(target === origin.comparison ? [scope, path] : [scope, path, target])}
									shown={path === selected}
									path={path}
									rows={rows}
									sequence={sequence}
									open={open}
									back={back}
								/>
							</Tabs.Panel>
						);
					})}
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
	open,
}: {
	disabled: boolean;
	mark: (row: LatestRow) => void;
	row: LatestRow;
	name: string;
	open: (row: LatestRow) => void;
}) {
	const { t } = useMessages(messages);
	const conflict = row.stage === "conflict";
	const badge = row.stage && t(row.stage === "partial" ? "partlyStaged" : row.stage);
	const reviewed = row.state === "reviewed";
	const unavailable = disabled || (!row.stamp && !row.index && !conflict);
	return (
		<FileTree.Item
			data-review-state={row.state}
			data-review-path={row.path}
			aria-disabled={unavailable}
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
				if (!unavailable) open(row);
			}}
			onClick={() => {
				if (!unavailable) open(row);
			}}
		>
			<FileTree.ItemIcon />
			<FileTree.ItemLabel className={styles.filename} data-review-name="">{name}</FileTree.ItemLabel>
			{badge && (
				<small className={styles.stage} data-stage={row.stage} title={badge} aria-label={badge}>
					{conflict ? "!" : row.stage === "indexOnly" ? t("stagedOnly") : row.stage === "staged" ? "S" : "◐"}
				</small>
			)}
			{conflict ? <small>{t("conflict")}</small> : (
				<>
					<small className={styles.gitStatus} title={t(row.status)} aria-label={t(row.status)} data-git-status={row.status}>
						{row.status[0].toUpperCase()}
					</small>
					{(row.state === "again" || row.state === "unknown") && (
						<small className={styles.warning}>● {row.overLimit ? t("overLimit", REVIEW_BYTES_MAX / 1048576) : t(row.state)}</small>
					)}
					<Checkbox.Root
						data-review-check={row.path}
						checked={reviewed}
						disabled={disabled || !row.stamp}
						aria-label={t(reviewed ? "undoFile" : "markFile", row.path)}
						onClick={(ev) => ev.stopPropagation()}
						onKeyDown={(ev) => ev.stopPropagation()}
						onCheckedChange={() => mark(row)}
					>
						<Checkbox.Indicator />
					</Checkbox.Root>
				</>
			)}
		</FileTree.Item>
	);
}
