import { appendedPath, lastName, pathBelow } from "@earendil-works/pi-roam/v1";

export type CountedNode = { id: string; name: string; count: number; children?: CountedNode[] };
/** Only verified files contribute folders and counts. Folder IDs double as the default expansion. */
export function countedTree(folder: string, counts: ReadonlyMap<string, number>, present: ReadonlySet<string>) {
	const items: CountedNode[] = [];
	const folders = new Map<string, CountedNode>();
	for (const [id, count] of counts) {
		if (!present.has(id)) continue;
		const names = pathBelow(folder, id);
		if (!names?.length) continue;
		let children = items;
		let path = folder;
		for (const name of names.slice(0, -1)) {
			path = appendedPath(path, name)!;
			let dir = folders.get(path);
			if (!dir) {
				dir = { id: path, name, count: 0, children: [] };
				folders.set(path, dir);
				children.push(dir);
			}
			dir.count += count;
			children = dir.children!;
		}
		children.push({ id, name: lastName(id), count });
	}
	const sort = (nodes: CountedNode[]) =>
		nodes.sort(
			(a, b) => Number(!!b.children) - Number(!!a.children) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
		);
	for (const dir of folders.values()) sort(dir.children!);
	return { items: sort(items), folders: [...folders.keys()] };
}
