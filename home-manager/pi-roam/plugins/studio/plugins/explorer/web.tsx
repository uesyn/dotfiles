import { defineFacet, idOf, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, FolderIcon, NotAvailable, plugin, useComponent, useMessages, useThings, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { messages as sdkMessages } from "../../review-sdk/messages.ts";
import { SourceBrowser } from "../../review-sdk/source-tree.tsx";
import { GitBadges, useOpenFile } from "../../review-sdk/contract.web.ts";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./explorer.module.css";

const token = plugin("uesyn.explorer").sidePart<ConversationKey | undefined>("tree");
function Explorer({ session, conversation, route }: SidePartProps<ConversationKey | undefined>) {
	const selected = route.value ?? conversation;
	return (
		<div className={styles.pane} data-explorer="">
			<ConversationPicker session={session} value={selected} onPick={route.go} />
			<ExplorerTree session={session} selected={selected} />
		</div>
	);
}

function ExplorerTree({ session, selected }: { session: SessionId; selected: ConversationKey }) {
	const { t } = useMessages(messages);
	const location = useConversationLocation(session, selected);
	const devices = useThings(session, { kind: ThisDevice });
	const open = useOpenFile();
	const Badges = useComponent(GitBadges);
	const [current, pick] = useState<{ scope: string; path: string }>();
	if (location.kind === "failed") return <ErrorLine text={location.error} />;
	if (location.kind === "loading") return <>{t("loading")}</>;
	if (location.kind !== "ready") return <NotAvailable />;
	const local = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine = location.chosen?.machine ?? (local && idOf(Machine, local));
	if (!machine) {
		if (devices.kind === "failed") return <ErrorLine text={devices.error} />;
		if (devices.kind === "loading") return <>{t("loading")}</>;
		return <NotAvailable />;
	}
	const folder = location.chosen?.folder;
	const scope = JSON.stringify([session, selected, machine, folder]);
	const tree = (badges?: ReadonlyMap<string, string>) => (
		<SourceBrowser
			badges={badges}
			key={scope}
			session={session}
			machine={machine}
			folder={folder}
			current={current?.scope === scope ? current.path : undefined}
			onPick={(path) => {
				pick({ scope, path });
				open(machine, path);
			}}
		/>
	);
	if (!Badges || !folder || !location.key) return tree();
	return (
		<Badges key={scope} session={session} machine={machine} folder={folder} conversation={location.key}>
			{tree}
		</Badges>
	);
}
export default defineFacet((_host, self) => {
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, [...messages.translations, ...sdkMessages.translations]);
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("title"),
			icon: FolderIcon,
			component: Explorer,
			route: conversationRoute,
			keepMounted: true,
		}),
	]);
});
