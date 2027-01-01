// Browser operations share the settings page's lifetime. Never leave a timer
// or message handler on the old page after a plugin apply.
export function delay(ms: number, signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		signal.throwIfAborted();
		const cancel = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", cancel);
			resolve();
		}, ms);
		signal.addEventListener("abort", cancel, { once: true });
	});
}

export async function challenge(
	worker: ServiceWorkerContainer,
	reg: ServiceWorkerRegistration,
	start: (signal: AbortSignal) => Promise<unknown>,
	lifetime: AbortSignal,
	timeout: Error,
) {
	lifetime.throwIfAborted();
	const controller = new AbortController();
	// AbortSignal.any is not available on every supported iOS version.
	const { signal } = controller;
	const cancel = () => controller.abort(lifetime.reason);
	lifetime.addEventListener("abort", cancel, { once: true });
	const timer = setTimeout(() => controller.abort(timeout), 45000);
	try {
		// Listen before starting the request: the push can beat the HTTP reply.
		const proof = new Promise<string>((resolve, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason), { once: true });
			worker.addEventListener(
				"message",
				(e) => {
					if (e.source === reg.active && e.data?.type === "pair" && typeof e.data.challenge === "string")
						resolve(e.data.challenge);
				},
				{ signal },
			);
		});
		const [value] = await Promise.all([proof, start(signal)]);
		return value;
	} finally {
		clearTimeout(timer);
		lifetime.removeEventListener("abort", cancel);
		controller.abort();
	}
}
