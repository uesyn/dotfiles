import { plugin } from "@earendil-works/pi-roam/v1";

import { Working } from "../../review-sdk/latest.ts";

export const changes = plugin("uesyn.changes");
export const comparisonPreference = changes.preference<Working>("comparison", {
	version: 1,
	schema: Working,
	default: "latest",
});
