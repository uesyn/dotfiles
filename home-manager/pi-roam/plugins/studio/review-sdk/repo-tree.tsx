import { FileTree } from "@earendil-works/elanor-react";
import { useMemo, useState, type ReactNode } from "react";

type Entry = { path: string };
export function repoParts(path: string) {
	// machine-paths: Git RepoPath uses slash-delimited names on every platform.
	return path.split("/");
}

// Build the filtered review hierarchy from candidates, not directory listings:
// deleted files and unexpanded folders must not disappear from a review.
type Folder<T> = { count: number; rows: T[]; folders: Map<string, Folder<T>> };
function tree<T extends Entry>(rows: T[]) {
	const root: Folder<T> = { count: 0, rows: [], folders: new Map() };
	for (const row of rows) {
		let dir = root;
		for (const name of repoParts(row.path).slice(0, -1)) {
			let child = dir.folders.get(name);
			if (!child) {
				child = { count: 0, rows: [], folders: new Map() };
				dir.folders.set(name, child);
			}
			child.count++;
			dir = child;
		}
		dir.rows.push(row);
	}
	return root;
}
// Navigation follows the same directory-first order as the rendered tree.
export function ordered<T extends Entry>(rows: T[]) {
	const output: T[] = [];
	function visit(dir: Folder<T>) {
		for (const child of dir.folders.values()) visit(child);
		output.push(...dir.rows);
	}
	visit(tree(rows));
	return output;
}

type Node<T> = { id: string; name: string } & ({ row: T } | { children: Node<T>[]; count: number });

function hierarchy<T extends Entry>(rows: T[]) {
	const folders: string[] = [];
	function visit(dir: Folder<T>, prefix: string) {
		const nodes: Node<T>[] = [];
		for (const [name, child] of dir.folders) {
			// The trailing slash distinguishes a directory from a deleted file at the same path.
			const id = `${prefix}${name}/`;
			folders.push(id);
			nodes.push({ id, name, children: visit(child, id), count: child.count });
		}
		for (const row of dir.rows) nodes.push({ id: row.path, name: repoParts(row.path).at(-1)!, row });
		return nodes;
	}
	return { items: visit(tree(rows), ""), folders };
}

export function Candidates<T extends Entry>({
	rows,
	current,
	label,
	children,
}: {
	rows: T[];
	current: string | undefined;
	label: string;
	children: (row: T, name: string) => ReactNode;
}) {
	const { items, folders } = useMemo(() => hierarchy(rows), [rows]);
	// Newly discovered folders start open. Filtering must not forget a manual collapse.
	const [closed, setClosed] = useState(() => new Set<string>());
	const expanded = useMemo(() => folders.filter((id) => !closed.has(id)), [folders, closed]);
	return (
		<FileTree.Root<Node<T>>
			aria-label={label}
			items={items}
			currentId={current ?? null}
			expanded={expanded}
			onExpandedChange={(ids) => {
				const open = new Set(ids);
				setClosed((previous) => {
					const next = new Set(previous);
					for (const id of folders) {
						if (open.has(id)) next.delete(id);
						else next.add(id);
					}
					return next;
				});
			}}
		>
			{({ node }) =>
				"row" in node ? (
					children(node.row, node.name)
				) : (
					<FileTree.Item>
						<FileTree.ItemIcon />
						<FileTree.ItemLabel>{node.name}</FileTree.ItemLabel>
						<small>{node.count}</small>
					</FileTree.Item>
				)
			}
		</FileTree.Root>
	);
}
