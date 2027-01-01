import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, GenerationTask, hook, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { events } from "./contract.ts";
import { notificationsPlugin as p } from "./plugin.ts";
import { transition } from "./policy.ts";

export default defineFacet((host) =>
	contribute(host, p.id("observe"), (self) => {
		const runtime = self.registry(WorkerRuntime),
			harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings);
		const target = self.get(events, { session: runtime.value.session });
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: p.id("notifications"),
				hooks: [
					hook(GenerationTask, {
						// Durable publishes this once, without awaiting us. A yield continuation has no
						// end; a queued input can already be the tail in the commit that ended this run.
						async onRunEnd(end, api, ctx) {
							const s = settings.value,
								h = harness.value;
							if (!s?.known || s.ended || !h || h.closing || api.conversationId !== conversationId(s.main)) return;
							const conversation = await h.durable.commit((tx) => tx.conversation(api.conversationId), ctx);
							const event = await transition(end, conversation, (id) => api.entry(id, ctx));
							const current = settings.value;
							if (!event || ctx.abortSignal?.aborted) return;
							if (!current?.known || current.ended || current.main !== s.main) return;
							await target.notify({ main: s.main, ...event }, ctx).catch(() => {});
						},
					}),
				],
			}),
		]);
	}),
);
