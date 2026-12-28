import { invalidQuestion, messages } from "./messages.ts";
import {
	defineFacet,
	contribute,
	forbidden,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	admitBySessionAccess,
	defineExtension,
	WorkerRuntime,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import {
	SessionHarness,
	SessionSettings,
	HarnessPlugins,
	HarnessSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { btw } from "./plugin.ts";
import { History, type Thread } from "./contract.ts";
import {
	Index,
	Body,
	WorkDoc,
	indexKey,
	fits,
	QUESTION,
	reconcile,
} from "./documents.ts";
import { questionTask, ready, target, same, LIMIT } from "./questions.ts";
import { conversationText } from "./context.ts";

export default defineFacet((host) => {
	// Only stream deltas are ephemeral. Reconnecting clients read committed state.
	const listeners = new Set<(task: number, text: string) => void>();
	let task: ReturnType<typeof questionTask>;
	contribute(host, btw.id("tasks"), (self) => {
		const harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings),
			options = self.registry(HarnessSettings);
		task = questionTask(
			{ harness, settings },
			self.registry(WorkerRuntime).value.session,
			() => options.value.stream,
			(id, text) => {
				for (const show of listeners) show(id, text);
			},
		);
		self.contribute(HarnessPlugins, [
			defineExtension({ name: btw.id("questions"), tasks: [task] }),
		]);
	});
	host.serve(
		History,
		({ conversation }, principal, _, scope) => {
			const harness = scope.registry(SessionHarness),
				settings = scope.registry(SessionSettings);
			const threads = scope.writable<Thread[]>([]),
				loaded = scope.writable(false),
				partial = scope.writable<{ task: number; text: string }[]>([]);
			function owner() {
				if (principal.kind !== "person")
					throw forbidden(messages("personOnly"), {
						message: messages.message("personOnly"),
					});
				return principal.person;
			}
			const key = () => indexKey(owner(), conversation);
			const refresh = scope.writable(0);
			scope.on(refresh, async (_, ctx) => {
				const open = harness.value;
				if (refresh.value && open && !open.closing)
					await reconcile(open.durable, key(), ctx);
			});
			scope.onLive(async (ctx) => {
				if (principal.kind !== "person") return;
				const who = key();
				const show = (task: number, text: string) => {
					if (!threads.value.some((t) => t.task === task)) return;
					const rest = partial.value.filter((x) => x.task !== task);
					if (text) rest.push({ task, text });
					partial.set(rest);
				};
				listeners.add(show);
				try {
					while (!ctx.abortSignal?.aborted) {
						const open = await until(harness, (x) => !!x, ctx);
						if (!open) break;
						let seq = 0;
						const update = (items: Thread[]) => {
							threads.set(items);
							partial.set(
								partial.value.filter((x) =>
									items.some((t) => t.task === x.task),
								),
							);
							loaded.set(true);
						};
						const observation = open.durable.observeCommits({
							advance({ changes }) {
								if (
									changes.some(
										(change) =>
											change.type === "task" &&
											change.value.kind === QUESTION &&
											change.value.state.status === "terminal" &&
											(!loaded.value ||
												threads.value.some(
													(row) => row.task === change.value.id,
												)),
									)
								) {
									queueMicrotask(() => {
										if (!ctx.abortSignal?.aborted && harness.value === open)
											refresh.set(refresh.value + 1);
									});
								}
								for (const change of changes)
									if (
										change.type === "document" &&
										change.record.kind === Index.definition.kind &&
										change.record.key === who
									) {
										seq++;
										queueMicrotask(() => {
											if (!ctx.abortSignal?.aborted && harness.value === open)
												update(
													change.kind === "change"
														? (change.value.items as Thread[])
														: [],
												);
										});
									}
							},
							end() {},
						});
						try {
							await reconcile(open.durable, who, ctx);
							const data = await open.durable.snapshot(Index, who, ctx);
							if (!seq && harness.value === open) update(data?.items ?? []);
							await until(harness, (x) => x !== open, ctx);
							loaded.set(false);
							threads.set([]);
							partial.set([]);
						} finally {
							observation.detach();
						}
					}
				} finally {
					listeners.delete(show);
				}
			});
			return {
				threads: () => scope.derive([threads], ([x]) => x),
				partial: () => scope.derive([partial], ([x]) => x),
				loaded: () => scope.derive([loaded], ([x]) => x),
				start: async ({ thread, turn, question }, context) => {
					const person = owner(),
						deadline = Date.now() + LIMIT;
					if (!question.trim())
						throw invalidQuestion("required");
					const ctx = withAbortSignal(
						AbortSignal.any([
							AbortSignal.timeout(LIMIT),
							...(context.abortSignal ? [context.abortSignal] : []),
						]),
						context,
					);
					const { open, main } = await ready(
						{ harness, settings },
						conversation,
						ctx,
					);
					const id = thread || crypto.randomUUID();
					const seed = {
						person,
						conversation,
						...(await target(main, open, conversation, ctx)),
						prefix: thread
							? ""
							: conversationText((await main.context(ctx)).messages),
					};
					return main.commit(async (tx) => {
						const index = await tx.doc(Index, key(), null);
						let row = index.items.find((x) => x.thread === id);
						if (!thread) {
							if (index.items.length >= 32)
								throw invalidQuestion("threadLimit");
							index.items.push({
								thread: id,
								task: 0,
								waiting: "",
								error: "",
								history: [],
							});
							row = index.items[index.items.length - 1];
						}
						if (!row || row.task || row.history.length !== turn)
							throw invalidQuestion("stateChanged");
						if (index.items.filter((x) => x.task).length >= 4)
							throw invalidQuestion("concurrencyLimit");
						const body = await tx.doc(Body, id, seed);
						if (!same(seed, body))
							throw invalidQuestion("targetChanged");
						body.deadline = deadline;
						await tx.doc(WorkDoc, id, null);
						const taskId = await tx.createTask(task, id, {
							ownership: { kind: "conversation" },
							background: true,
						});
						row.task = taskId;
						row.error = "";
						row.waiting = question;
						if (!fits(index.items))
							throw invalidQuestion("historyLimit");
						return { thread: id, task: Number(taskId) };
					}, ctx);
				},
				stop: async ({ thread, task }, ctx) => {
					const { open } = await ready(
						{ harness, settings },
						conversation,
						ctx,
					);
					const row = (
						await open.durable.snapshot(Index, key(), ctx)
					)?.items.find((x) => x.thread === thread);
					if (task && row?.task === task)
						await open.durable.abortTask(task as TaskId, ctx);
					return null;
				},
				remove: async ({ thread }, ctx) => {
					const { open } = await ready(
						{ harness, settings },
						conversation,
						ctx,
					);
					// Remove first: even a crash before abortTask cannot revive this generation.
					const id = await open.durable.commit(async (tx) => {
						const index = await tx.doc(Index, key(), null),
							i = index.items.findIndex((x) => x.thread === thread);
						if (i < 0) return;
						const { task } = index.items[i]!;
						index.items.splice(i, 1);
						await tx.retireDoc(Body, thread);
						if (task) await tx.retireDoc(WorkDoc, thread);
						return task;
					}, ctx);
					if (id) await open.durable.abortTask(id as TaskId, ctx);
					return id !== undefined;
				},
			};
		},
		{ admit: admitBySessionAccess(History) },
	);
});
