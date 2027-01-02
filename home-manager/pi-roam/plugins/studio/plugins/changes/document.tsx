import { Button, IconButton } from "@earendil-works/elanor-react";
import {
	SearchField,
	FolderIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	RefreshIcon,
	ErrorLine,
	type PlainAccess,
	useAction,
	useComponent,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import layout from "./mode.module.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { SnapshotViewer, type SnapshotProps, type Scope } from "../../review-sdk/contract.web.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { expand } from "../../review-sdk/diff-context.ts";
import { pagePatch } from "./lines.ts";
import { messages } from "./messages.ts";
import {
	type Latest,
	type Comparison,
	type LatestList,
	type LatestView,
	type ReviewCursor,
	REVIEW_EXPANSIONS_MAX,
	REVIEW_WARNING_BYTES,
	type LatestRow,
} from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";

type Opened = { row: LatestRow; preview: LatestView; cursor: ReviewCursor };

export type ReviewContext = {
	session: Scope["session"];
	at: { machine: Scope["machine"]; folder: string };
	api: PlainAccess<typeof Latest>;
	data: LatestList;
	reload: () => void;
	busy: boolean;
	failed: boolean;
};

export function ReviewDocument({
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
}: ReviewContext & {
	origin: { comparison: Comparison; pin: () => () => void };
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
