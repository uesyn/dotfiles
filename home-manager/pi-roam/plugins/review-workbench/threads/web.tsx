import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { Source, BindArea } from "./source.tsx";
// Keep the original tab token for saved layouts and register a separate session inbox.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, ChatBubbleIcon, CheckRow, Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { FileIndex, ReviewAnnotations } from "../review-sdk/contract.web.ts";
import { Inbox, ThreadIndex, ThreadAnnotations } from "./integration.tsx";
import { ThreadsPane } from "./changes-pane.tsx";
import { conversationRoute } from "../review-sdk/conversation.ts";
import { REVIEW_SWITCHES, ReviewComments, ReviewToolsKind } from "./contract.ts";
import { ChangesPaneToken, InboxToken } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ReviewCommentsBody } from "./sent-row.tsx";

export default defineFacet((_host, self) => {
	fileViewer(self, {
		viewer: "local.threads.source",
		title: messages.message("viewer"),
		extensions:
			"ts tsx js jsx mts cjs mjs py go rs java kt swift cs rb scala c cc cpp h hpp php lua sh bash zsh fish sql css scss vue svelte graphql proto tf toml json jsonc yaml yml xml txt nix zig ex exs dart ini conf env mod sum md mdx".split(
				" ",
			),
		holds: "text",
		component: Source,
	});
	self.contribute(Components, [componentOf(FileIndex, ThreadIndex), componentOf(ReviewAnnotations, ThreadAnnotations)]);
	self.contribute(SessionParts, [
		sidePart({
			token: InboxToken,
			title: messages.message("title"),
			icon: ChatBubbleIcon,
			component: Inbox,
			keepMounted: true,
		}),
		sidePart({
			token: ChangesPaneToken,
			title: messages.message("combined"),
			icon: CallSplitIcon,
			component: ThreadsPane,
			commands: BindArea,
			route: conversationRoute,
			// Drawing it again reads the repository and the patches anew and drops the range, the layout, Viewed and the
			// scroll: kept mounted while another view shows.
			keepMounted: true,
		}),
	]);
	entryRenderer(self, ReviewComments, ReviewCommentsBody);
	self.contribute(Translations, messages.translations);
	switchesPage(self, ReviewToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CallSplitIcon,
		switches: REVIEW_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			region: { label: messages.message("toolRegion") },
			comments: { label: messages.message("toolComments") },
			comment: { label: messages.message("toolComment") },
			reply: { label: messages.message("toolReply") },
			resolve: { label: messages.message("toolResolve"), line: messages.message("toolResolveLine") },
		},
	});
});
