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

export async function fingerprint(subscription: PushSubscription) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subscription.endpoint));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Chrome and the installed Android app share a profile but not a notification
// scope. Keep one lock (the original scope) across both in web.tsx.
export function pushWorkers(workers: ServiceWorkerContainer, own: string, pathname: string) {
	const scope = pathname.startsWith("/pwa/") ? `/pwa${own}` : own;
	async function matching(path: string, expected: string) {
		const reg = await workers.getRegistration(path);
		// A lookup also returns Pi's root worker when we have none of our own.
		if (!reg || new URL(reg.scope).pathname !== path) return;
		const sub = await reg.pushManager.getSubscription();
		if (sub && (await fingerprint(sub)) === expected) return { reg, sub };
	}
	return {
		register: () => workers.register(scope + "sw.js", { scope }),
		async needsMigration(current: string) {
			return scope !== own && !!(await matching(own, current));
		},
		async remove(current: string) {
			const local = (await matching(scope, current)) ?? (scope !== own && (await matching(own, current)));
			if (local) await local.sub.unsubscribe();
		},
		async confirm(save: () => Promise<{ previous?: string }>) {
			// The server atomically replaces this login's record. Only then retire
			// its old subscription, checking again under the lock after any prompt.
			const { previous } = await save();
			if (scope === own || !previous) return;
			const old = await matching(own, previous);
			if (old && (await old.sub.unsubscribe())) await old.reg.unregister();
		},
	};
}
