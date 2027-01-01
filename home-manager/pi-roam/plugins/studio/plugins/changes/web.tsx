import { Button } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs, type ChangedFile, type Stack, type VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import {
	componentOf,
	Components,
	ErrorLine,
	NotAvailable,
	type PlainAccess,
	plugin,
	useHeld,
	useMessages,
	PluginTexts,
	PublishedWithChangesIcon,
	TaskAltIcon,
} from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { ReviewMode, GitBadges, Viewer } from "../../review-sdk/contract.web.ts";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { currentPick, rangeOf, type Picked } from "../../review-sdk/range.ts";
import { useTurnEnds } from "../../review-sdk/turns.ts";
import { Filters, statuses } from "./filters.tsx";
import { TreeBadges } from "./surface.tsx";
import { Mode } from "./mode.tsx";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./changes.module.css";

const token = plugin("uesyn.changes").sidePart<ConversationKey | undefined>("navigator");
function Changes({ session, conversation, route }: SidePartProps<ConversationKey | undefined>) {
	const { t } = useMessages(messages);
	const selected = route.value ?? conversation;
	const where = useConversationLocation(session, selected);
	return (
		<div className={styles.pane} data-review-changes="">
			<ConversationPicker session={session} value={selected} onPick={route.go} />
			{where.kind === "loading" ? (
				<>{t("loading")}</>
			) : where.kind === "failed" ? (
				<ErrorLine text={where.error} />
			) : where.kind !== "ready" || !where.chosen ? (
				<NotAvailable />
			) : (
				<Repository
					key={JSON.stringify([session, where.key, where.chosen])}
					session={session}
					at={where.chosen}
					conversation={where.key}
				/>
			)}
		</div>
	);
}

type Calls = PlainAccess<typeof Vcs>;
function Repository({
	at,
	session,
	conversation,
}: {
	at: Location;
	session: SessionId;
	conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const held = useHeld(Vcs, { session }, [] as const);
	const api = held.kind === "ready" ? held.held.plain : undefined;
	const turns = useTurnEnds(session, conversation);
	const [refresh, reload] = useState(0);
	const request = useMemo(() => api && { api, turns, refresh }, [api, turns, refresh]);
	const stack = useLoad(request, ({ api }, ctx) => api.stack({ at }, ctx));
	if (held.kind === "failed") return <ErrorLine text={held.error} />;
	if (held.kind === "unavailable") return <NotAvailable />;
	return (
		<>
			<Button density="compact" hierarchy="tertiary" onClick={() => reload((n) => n + 1)}>
				{t("refresh")}
			</Button>
			{stack.kind === "failed" ? (
				<ErrorLine text={stack.error} />
			) : stack.kind !== "ready" || !api ? (
				<>{t("loading")}</>
			) : stack.value.kind === "none" ? (
				<>{t("noRepo")}</>
			) : (
				<div inert={stack.stale} className={styles.list}>
					<Ranges key={stack.value.stack.root} api={api} at={at} stack={stack.value.stack} />
				</div>
			)}
		</>
	);
}

type Repo = { api: Calls; at: Location; stack: Stack };
function Ranges({ api, at, stack }: Repo) {
	const { t } = useMessages(messages);
	const [picked, pick] = useState<Picked>();
	const working = stack.revisions[0]?.kind === "working" ? stack.revisions[0].revision : undefined;
	const current = currentPick(
		stack.revisions,
		picked ?? (working ? { kind: "revisions", anchor: working, other: working } : { kind: "all" }),
	);
	if (picked && picked !== current) pick(current);
	const range = useMemo(() => rangeOf(stack.revisions, current), [stack, picked]);
	return (
		<>
			<strong>{stack.branch || t("detached")}</strong>
			<details>
				<summary>
					{!range
						? t("noChanges")
						: current.kind === "all"
							? t("allChanges")
							: range.from === working && range.to === working
								? t("working")
								: `${range.from.slice(0, 8)} … ${range.to.slice(0, 8)}`}
				</summary>
				<Button density="compact" onClick={() => pick({ kind: "all" })}>
					{t("allChanges")}
				</Button>
				<p>{t("extend")}</p>
				{stack.revisions.map((r) => (
					<Button
						density="compact"
						hierarchy="tertiary"
						key={r.revision}
						className={styles.row}
						aria-pressed={range?.from === r.revision || range?.to === r.revision}
						onClick={(e) =>
							pick({
								kind: "revisions",
								anchor: e.shiftKey && current.kind === "revisions" ? current.anchor : r.revision,
								other: r.revision,
							})
						}
					>
						{r.kind === "working" ? t("working") : `${r.short} ${r.title}`}
					</Button>
				))}
				{stack.cut && <>{t("older")}</>}
			</details>
			{range && <Listing key={JSON.stringify(range)} api={api} at={at} stack={stack} range={range} />}
		</>
	);
}

type Status = ChangedFile["status"];

function Listing({ api, at, stack, range, folder }: Repo & { range: VcsRange; folder?: string }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const request = useMemo(() => ({ at, range, folder }), [at, range, folder]);
	const list = useLoad(request, (args, ctx) => api.files(args, ctx));
	const [expanded, expand] = useState<string[]>([]);
	const [filters, setFilters] = useState<Status[]>([]);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind !== "ready" || list.stale) return <>{t("loading")}</>;
	const { files, folders, cut } = list.value;
	// pi.vcs groups only newly added directories. Count their files without
	// fetching their children or double-counting them when expanded.
	const grouped = folders.reduce((n, item) => n + item.files, 0);
	const counts = new Map<Status, number>([["added", grouped]]);
	for (const file of files) counts.set(file.status, (counts.get(file.status) ?? 0) + 1);
	const matches = (status: Status) => filters.length === 0 || filters.includes(status);
	const visible = files.filter((file) => matches(file.status));
	const total = files.length + grouped;
	const shown = visible.length + (matches("added") ? grouped : 0);
	return (
		<>
			{cut && <p role="status">{t("more")}</p>}
			{!folder && <Filters items={statuses} counts={counts} total={total} selected={filters} select={setFilters} />}
			{!shown && !cut && <p>{filters.length ? t("noMatches") : t("noChanges")}</p>}
			{matches("added") &&
				folders.map((item) => (
					<div key={item.path}>
						<Button
							density="compact"
							hierarchy="tertiary"
							className={styles.row}
							aria-expanded={expanded.includes(item.path)}
							onClick={() =>
								expand((old) => (old.includes(item.path) ? old.filter((p) => p !== item.path) : [...old, item.path]))
							}
						>
							{item.path}/ ({item.files})
						</Button>
						{expanded.includes(item.path) && (
							<Listing api={api} at={at} stack={stack} range={range} folder={item.path} />
						)}
					</div>
				))}
			{visible.map((file) => (
				<Button
					density="compact"
					hierarchy="tertiary"
					key={file.path}
					className={styles.row}
					data-review-file={file.path}
					title={file.path}
					onClick={() =>
						side?.open(
							Viewer,
							{ kind: "diff", machine: at.machine, root: stack.root, path: file.path, range },
							{ pending: true },
						)
					}
				>
					<small data-git-status={file.status}>{t(file.status)}</small>
					<span>{file.path}</span>
					<small>{file.binary ? t("binary") : `+${file.additions} −${file.deletions}`}</small>
				</Button>
			))}
		</>
	);
}
export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(GitBadges, TreeBadges), componentOf(ReviewMode, Mode)]);
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		// Standalone transcript hosts have no Studio toolbar.
		sidePart({
			token: plugin("uesyn.changes").sidePart<ConversationKey | undefined>("review"),
			title: messages.message("review"),
			icon: TaskAltIcon,
			route: conversationRoute,
			component: ({ session, conversation, route }) => (
				<Mode session={session} conversation={route.value ?? conversation} />
			),
		}),
		sidePart({
			token,
			title: messages.message("title"),
			icon: PublishedWithChangesIcon,
			component: Changes,
			route: conversationRoute,
			keepMounted: true,
		}),
	]);
});
