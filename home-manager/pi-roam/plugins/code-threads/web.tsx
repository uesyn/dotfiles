import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { Source, BindArea } from "./source.tsx";
// The version control plugin's web facet: the Changes pane as a side entry of a session view (`SessionParts`), a
// person's sent review comments in the transcript, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, CheckRow } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ThreadsPane } from "./changes-pane.tsx";
import { changesRoute } from "./changes-route.ts";
import { REVIEW_SWITCHES, ReviewComments, ReviewToolsKind } from "./contract.ts";
import { ChangesPaneToken } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ReviewCommentsBody } from "./sent-row.tsx";

export default defineFacet((_host, self) => {
	fileViewer(self, {
		viewer: "local.code-threads.source",
		title: messages.message("viewer"),
		extensions:
			"ts tsx js jsx mts cjs mjs py go rs java kt swift cs rb scala c cc cpp h hpp php lua sh bash zsh fish sql css scss vue svelte graphql proto tf toml json jsonc yaml yml xml txt nix zig ex exs dart ini conf env mod sum md mdx".split(
				" ",
			),
		holds: "text",
		component: Source,
	});
	self.contribute(SessionParts, [
		sidePart({
			token: ChangesPaneToken,
			title: messages.message("title"),
			icon: CallSplitIcon,
			component: ThreadsPane,
			commands: BindArea,
			route: changesRoute,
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
