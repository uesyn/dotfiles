import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { Source, BindArea } from "./source.tsx";

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CallSplitIcon,
	CheckRow,
	Components,
	componentOf,
	ForumIcon,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { FileIndex, ReviewAnnotations, ReviewThreads } from "../../review-sdk/contract.web.ts";
import { Inbox, ThreadIndex, ThreadAnnotations, RangeThreads } from "./integration.tsx";
import { REVIEW_SWITCHES, ReviewComments, ReviewToolsKind } from "./contract.ts";
import { InboxToken } from "./contract.web.ts";
import { messages, pluginTexts } from "./messages.ts";
import { ReviewCommentsBody } from "./sent-row.tsx";

export default defineFacet((_host, self) => {
	fileViewer(self, {
		viewer: "uesyn.threads.source",
		title: messages.message("viewer"),
		extensions:
			"ts tsx js jsx mts cjs mjs py go rs java kt swift cs rb scala c cc cpp h hpp php lua sh bash zsh fish sql css scss vue svelte graphql proto tf toml json jsonc yaml yml xml txt nix zig ex exs dart ini conf env mod sum md mdx".split(
				" ",
			),
		holds: "text",
		component: Source,
	});
	self.contribute(Components, [
		componentOf(ReviewThreads, RangeThreads),
		componentOf(FileIndex, ThreadIndex),
		componentOf(ReviewAnnotations, ThreadAnnotations),
	]);
	self.contribute(SessionParts, [
		sidePart({
			token: InboxToken,
			title: messages.message("title"),
			icon: ForumIcon,
			component: Inbox,
			commands: BindArea,
			keepMounted: true,
		}),
	]);
	entryRenderer(self, ReviewComments, ReviewCommentsBody);
	self.contribute(PluginTexts, pluginTexts);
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
