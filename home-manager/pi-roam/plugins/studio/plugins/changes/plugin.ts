import { plugin } from "@earendil-works/pi-roam/v1";

import { Comparison } from "../../review-sdk/latest.ts";

export const changes = plugin("uesyn.changes");
export const comparisonPreference = changes.preference<Comparison>("comparison", {
	version: 1,
	schema: Comparison,
	default: "latest",
});
