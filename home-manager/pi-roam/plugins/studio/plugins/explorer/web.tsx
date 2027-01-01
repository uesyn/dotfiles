import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, FolderIcon, NotAvailable, plugin, useMessages, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { messages as sdkMessages } from "../../review-sdk/messages.ts";
import { SourceBrowser } from "./source-tree.tsx";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import { useOpenFile } from "../../review-sdk/contract.web.ts";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./explorer.module.css";

const token = plugin("uesyn.explorer").sidePart<ConversationKey | undefined>("tree");
function Explorer({ session, conversation, route }: SidePartProps<ConversationKey | undefined>) {
	const { t } = useMessages(messages);
	const selected = route.value ?? conversation;
	const location = useConversationLocation(session, selected);
	const open = useOpenFile();
	const [current, pick] = useState<{ scope: string; path: string }>();
	if (location.kind === "failed") return <ErrorLine text={location.error} />;
	if (location.kind === "loading") return <>{t("loading")}</>;
	if (location.kind !== "ready") return <NotAvailable />;
	const { machine, folder } = location.chosen ?? {};
	if (!machine || !folder) return <NotAvailable />;
	const scope = JSON.stringify([session, selected, machine, folder]);
	return (
		<div className={styles.pane} data-explorer="">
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
