import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { componentOf, Components, plugin, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ReviewMode, GitBadges } from "../../review-sdk/contract.web.ts";
import { conversationRoute } from "../../review-sdk/conversation.ts";
import { TreeBadges } from "./surface.tsx";
import { FactCheckIcon, Mode } from "./mode.tsx";
import { messages, pluginTexts } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(GitBadges, TreeBadges), componentOf(ReviewMode, Mode)]);
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		// Standalone transcript hosts have no Studio toolbar.
		sidePart({
			token: plugin("uesyn.changes").sidePart<ConversationKey | undefined>("review"),
			title: messages.message("review"),
			icon: FactCheckIcon,
			route: conversationRoute,
			component: ({ session, conversation, route }) => (
				<Mode session={session} conversation={route.value ?? conversation} />
			),
		}),
	]);
});
