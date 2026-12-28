import { setTimeout as wait } from "node:timers/promises";

// Reserve a start time instead of dropping distinct events in the same second.
// Never let a worker queue beyond the delivery horizon.
export function schedule(next: Map<string, number>, session: string, now: number, expires: number) {
	const start = Math.max(now + 250, next.get(session) ?? 0);
	if (start >= expires) return;
	next.set(session, start + 1000);
	return start;
}

// Bound accepted events as well as network concurrency. Check duplicates only
// after admission, so overload cannot fill the deduplication cache.
export function admission(total = 64, perSession = 8) {
	const pending = new Map<string, number>();
	return (session: string) => {
		const count = pending.get(session) ?? 0;
		if (total === 0 || count >= perSession) return;
		total--;
		pending.set(session, count + 1);
		return () => {
			total++;
			const left = pending.get(session)! - 1;
			if (left) pending.set(session, left);
			else pending.delete(session);
		};
	};
}

// Don't put the entire device list in the shared FIFO. Each event contributes
// at most eight waiters, including attempts that are sleeping between retries.
export async function fanOut<T>(devices: T[], visit: (device: T) => Promise<void>, active: () => boolean) {
	const remaining = devices.values();
	async function lane() {
		while (active()) {
			const item = remaining.next();
			if (item.done) return;
			try {
				await visit(item.value);
			} catch {
				/* A bad subscription cannot block other devices. */
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(8, devices.length) }, lane));
}

// One FIFO across sessions. A sleeping retry never holds a slot ahead of
// another device's first attempt. Transfer the slot directly to the next waiter.
export function deliveryPool(capacity: number) {
	const queue: (() => void)[] = [];
	return async function attempt<T>(run: () => Promise<T>): Promise<T> {
		if (capacity > 0) capacity--;
		else await new Promise<void>((resolve) => queue.push(resolve));
		try {
			return await run();
		} finally {
			const next = queue.shift();
			if (next) next();
			else capacity++;
		}
	};
}

export async function retryDelivery(attempt: () => Promise<number>, expires: number, signal?: AbortSignal) {
	for (let n = 0; n < 3 && Date.now() < expires && !signal?.aborted; n++) {
		const status = await attempt();
		if (status !== 429 && status < 500) return;
		const delay = 2000 * 2 ** n;
		if (n === 2 || Date.now() + delay >= expires) return;
		await wait(delay, undefined, { signal });
	}
}
