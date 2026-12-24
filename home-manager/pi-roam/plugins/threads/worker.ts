// The version control plugin on a session's worker: the agents' review tools in the namespace `local__threads__tools`, given through
// the review tools thing in effect, each while its switch is on (`switchedTools`), with the kind's own make, config and
// switch. A comment is placed where the calling conversation works, read from the open harness at the call.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { REVIEW_SWITCHES, REVIEW_TOOLS, ReviewToolsKind } from "./contract.ts";
import { vcsPlugin } from "./plugin.ts";
import { reviewTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, ReviewToolsKind, {
		description: "Manage Threads tool switches.",
		names: REVIEW_SWITCHES,
		seed: "Threads tools",
	});
	// The tools read registries (the session, the open harness): a facet's setup only contributes, so they come from a
	// host-lifetime object of its own.
	contribute(host, vcsPlugin.id("agent"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		switchedTools(
			self,
			ReviewToolsKind,
			reviewTools(session, async (conversation, context) =>
				harness.value?.location(conversationKey(conversation), context),
			),
			{
				name: REVIEW_TOOLS,
				description:
					"Threads on source, image/PDF regions and Git diffs. Read selected threads, reply inline, comment or resolve.",
			},
		);
	});
});
