// One queue per page, shared by settings panels across unmounts. An accepted
// edit belongs to the sign-in, not the panel. Reopening must see its result.
export function settingsQueue() {
	let tail = Promise.resolve();
	function write(task: () => Promise<unknown>) {
		const result = tail.then(task);
		// Report a failure to its caller without blocking later edits or reads.
		tail = result.then(() => {}, () => {});
		return result;
	}
	async function read<T>(signal: AbortSignal, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
		for (;;) {
			signal.throwIfAborted();
			const before = tail;
			await before;
			signal.throwIfAborted();
			if (before !== tail) continue;
			const value = await task(signal);
			signal.throwIfAborted();
			if (before === tail) return value;
		}
	}
	return { write, read };
}
