import { Button, Checkbox } from "@earendil-works/elanor-react";
import { collect, defineFacet, type FolderPath, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs, type Stack, type VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import {
	CallSplitIcon,
	ErrorLine,
	NotAvailable,
	type PlainAccess,
	plugin,
	usePageSlot,
	useHeld,
	useMessages,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { Viewer, ViewerExtensions, type RenderProps } from "../../review-sdk/contract.web.ts";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { currentPick, rangeOf, type Picked } from "../../review-sdk/range.ts";
import { useTurnEnds } from "../../review-sdk/turns.ts";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./changes.module.css";

// Page-only progress. The working tree and a committed comparison never share a check mark.
const viewedFiles = plugin("uesyn.changes").pageSlot<string[]>("viewed", { initial: [] });
function progressKey(session: SessionId, machine: MachineId, root: FolderPath, range: VcsRange) {
	return JSON.stringify([session, machine, root, range.from, range.to]);
}

function Progress({ resource, session }: RenderProps) {
	if (resource.kind !== "diff") return null;
	return <Viewed session={session} {...resource} />;
}
function Viewed({
	session,
	machine,
	root,
	range,
	path,
}: {
	session: SessionId;
	machine: MachineId;
	root: FolderPath;
	range: VcsRange;
	path: string;
}) {
	const { t } = useMessages(messages);
	const [viewed, mark] = usePageSlot(viewedFiles, progressKey(session, machine, root, range));
	return (
		<label>
			<Checkbox.Root
				data-review-viewed=""
				checked={viewed.includes(path)}
				onCheckedChange={(on) => {
					mark((old) => (on ? [...new Set([...old, path])] : old.filter((p) => p !== path)));
				}}
			>
				<Checkbox.Indicator />
			</Checkbox.Root>{" "}
			{t("viewed")}
		</label>
	);
}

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
					<Ranges session={session} key={stack.value.stack.root} api={api} at={at} stack={stack.value.stack} />
				</div>
			)}
		</>
	);
}

type Repo = { session: SessionId; api: Calls; at: Location; stack: Stack };
function Ranges({ session, api, at, stack }: Repo) {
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
					<button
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
					</button>
				))}
				{stack.cut && <>{t("older")}</>}
			</details>
			{range && <Listing session={session} key={JSON.stringify(range)} api={api} at={at} stack={stack} range={range} />}
		</>
	);
}

function Listing({ session, api, at, stack, range, folder }: Repo & { range: VcsRange; folder?: string }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const [viewed] = usePageSlot(viewedFiles, progressKey(session, at.machine, stack.root, range));
	const request = useMemo(() => ({ at, range, folder }), [at, range, folder]);
	const list = useLoad(request, (args, ctx) => api.files(args, ctx));
	const [expanded, expand] = useState<string[]>([]);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind !== "ready" || list.stale) return <>{t("loading")}</>;
	return (
		<>
			{list.value.folders.map((item) => (
				<div key={item.path}>
					<button
						className={styles.row}
						aria-expanded={expanded.includes(item.path)}
						onClick={() =>
							expand((old) => (old.includes(item.path) ? old.filter((p) => p !== item.path) : [...old, item.path]))
						}
					>
						{item.path}/ ({item.files})
					</button>
					{expanded.includes(item.path) && (
						<Listing session={session} api={api} at={at} stack={stack} range={range} folder={item.path} />
					)}
				</div>
			))}
			{list.value.files.map((file) => (
				<button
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
					<small>{viewed.includes(file.path) ? "✓" : file.status[0].toUpperCase()}</small>
					<span>{file.path}</span>
					<small>{file.binary ? t("binary") : `+${file.additions} −${file.deletions}`}</small>
				</button>
			))}
			{list.value.cut && <>{t("more")}</>}
		</>
	);
}
export default defineFacet((_host, self) => {
	collect(self, ViewerExtensions, [
		{ id: "uesyn.changes.progress", accepts: (r) => r.kind === "diff", toolbar: Progress },
	]);
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("title"),
			icon: CallSplitIcon,
			component: Changes,
			route: conversationRoute,
			keepMounted: true,
		}),
	]);
});
