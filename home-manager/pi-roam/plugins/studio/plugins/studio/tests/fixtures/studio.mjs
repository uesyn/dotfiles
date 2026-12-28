import { after } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import { subset } from "../../../../tests/review.mjs";

// Stage only runtime files outside the development SDK. Upgrade tests stage
// Studio itself separately so they can swap revisions in a running host.
export const companions = ["explorer", "changes", "viewers", "threads", "btw", "worktree-session"];
export const studioRoot = BROWSER_SKIP ? undefined : await subset({ after }, ["studio", ...companions]);
