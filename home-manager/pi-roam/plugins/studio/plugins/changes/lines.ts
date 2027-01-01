// Compare the exact displayed text, not a mutable Git range. Keep terminators
// in the keys. For very large edits replace the middle as a whole, never truncate.
export type Line = { change: "same" | "add" | "remove"; text: string };
export function compareLines(before: string, after: string): Line[] {
	const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
	const a = lines(before), b = lines(after);
	let i = 0, j = 0, x = a.length, y = b.length;
	const rows: Line[] = [];
	const same = () => { rows.push({ change: "same", text: a[i++]! }); j++; };
	const remove = () => rows.push({ change: "remove", text: a[i++]! });
	const add = () => rows.push({ change: "add", text: b[j++]! });
	while (i < x && a[i] === b[j]) same();
	while (x > i && y > j && a[x - 1] === b[y - 1]) { x--; y--; }
	const start = i, width = y - j + 1;
	const size = (x - i + 1) * width;
	if (size <= 1_000_000) {
		const costs = new Uint32Array(size);
		const index = (u: number, v: number) => (u - start) * width + v - start;
		for (let u = x - 1; u >= i; u--) for (let v = y - 1; v >= j; v--) {
			const k = index(u, v);
			costs[k] = a[u] === b[v] ? 1 + costs[k + width + 1]! : Math.max(costs[k + width]!, costs[k + 1]!);
		}
		while (i < x && j < y) {
			if (a[i] === b[j]) same();
			else if (costs[index(i + 1, j)]! >= costs[index(i, j + 1)]!) remove();
			else add();
		}
	}
	while (i < x) remove();
	while (j < y) add();
	while (i < a.length) same();
	return rows;
}
