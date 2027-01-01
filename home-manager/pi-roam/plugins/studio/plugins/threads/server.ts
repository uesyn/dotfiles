// Threads owns its review store and tools. pi.vcs provides the backend registry.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { REVIEW_SWITCHES, ReviewToolsKind } from "./contract.ts";
import { vcsPlugin } from "./plugin.ts";
import { Deliveries } from "./send.ts";
import { CommentsStore, serveStore } from "./store.ts";
import { serveVcs } from "./vcs-object.ts";

/** The review tools' switches, a value per thing (`switchesValue`). */
const ReviewSwitches = vcsPlugin.thingValue(ReviewToolsKind, "switch-values", switchesValue(REVIEW_SWITCHES));

// The review tools kind's switches are the harness's (`serveToolSwitches`).
export default defineFacet((host, self) => {
	serveToolSwitches(host, ReviewToolsKind, REVIEW_SWITCHES, ReviewSwitches);
	const deliveries = new Deliveries();
	serveStore(host, deliveries);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(CommentsStore, {})).clear({ session }, ctx);
	});
	serveVcs(host, deliveries);
});
