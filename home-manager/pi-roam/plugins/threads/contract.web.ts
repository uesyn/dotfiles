import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin } from "@earendil-works/pi-roam/v1/web";

const vcsWeb = plugin("local.threads");
// The original combined view keeps its identity for saved layouts and links.
export const ChangesPaneToken = vcsWeb.sidePart<ConversationKey | undefined>("changes");
export const InboxToken = vcsWeb.sidePart<undefined>("inbox");
