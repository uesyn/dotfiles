import { defineFacet, idOf, Translations } from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, FolderIcon, NotAvailable, plugin, useMessages, useThings, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { messages as sdkMessages } from "../../review-sdk/messages.ts";
import { SourceBrowser } from "../../review-sdk/source-tree.tsx";
import { useOpenFile } from "../../review-sdk/contract.web.ts";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages, pluginTexts } from "./messages.ts";

const token = plugin("uesyn.explorer").sidePart<ConversationKey | undefined>("tree");
function Explorer({ session, conversation, route }: SidePartProps<ConversationKey | undefined>) {
	const { t } = useMessages(messages);
	const selected = route.value ?? conversation;
	const location = useConversationLocation(session, selected);
	const devices = useThings(session, { kind: ThisDevice });
	const open = useOpenFile();
	const [current, pick] = useState<{ scope: string; path: string }>();
	if (location.kind === "failed") return <ErrorLine text={location.error} />;
	if (location.kind === "loading") return <>{t("loading")}</>;
	if (location.kind !== "ready") return <NotAvailable />;
	const local = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine = location.chosen?.machine ?? (local && idOf(Machine, local));
	if (!machine) return devices.kind === "loading" ? <>{t("loading")}</> : <NotAvailable />;
	const folder = location.chosen?.folder;
	const scope = JSON.stringify([session, selected, machine, folder]);
	return (
		<div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, minWidth: 0 }} data-explorer="">
			<ConversationPicker session={session} value={selected} onPick={route.go} />
			<SourceBrowser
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
		</div>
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
