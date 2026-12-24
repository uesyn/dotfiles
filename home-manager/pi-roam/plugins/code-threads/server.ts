// Code Threads owns its review store and tools. pi.vcs provides the backend registry.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { REVIEW_SWITCHES, ReviewToolsKind } from "./contract.ts";
import { vcsPlugin } from "./plugin.ts";
import { Deliveries } from "./send.ts";
import { serveStore } from "./store.ts";
import { serveVcs } from "./vcs-object.ts";

/** The review tools' switches, a value per thing (`switchesValue`). */
const ReviewSwitches = vcsPlugin.thingValue(ReviewToolsKind, "switches", switchesValue(REVIEW_SWITCHES));

// The review tools kind's switches are the harness's (`serveToolSwitches`).
export default defineFacet((host) => {
	serveToolSwitches(host, ReviewToolsKind, REVIEW_SWITCHES, ReviewSwitches);
	const deliveries = new Deliveries();
	serveStore(host, deliveries);
	serveVcs(host, deliveries);
});
