// Where a review's threads show in a file's diff (`placeThreads`): a thread is found by its anchor's last line on its
// side, at its number when that line's text is still the anchor's, else wherever the anchor's lines stand together on
// that side; a thread found nowhere is outdated (its lines changed or left the range), listed apart rather than lost.

import { appendedPath, pathBelow } from "@earendil-works/pi-roam/v1";
import { rowOf } from "../../review-sdk/annotations.ts";
import type { Comment } from "./contract.ts";
import type { DiffRow } from "../../review-sdk/patch.ts";

/** A thread: its first comment (which holds the anchor) and its replies, oldest first. */
export type Thread = { readonly start: Comment; readonly replies: readonly Comment[] };

/** Where a file's threads show: after which row (by index), and the ones found nowhere. */
export type Placed = {
	readonly at: ReadonlyMap<number, readonly Thread[]>;
	readonly outdated: readonly Thread[];
};

/** `comments` as threads, in the order their first comments were written. */
export function threadsOf(comments: readonly Comment[]): Thread[] {
	const starts: Comment[] = [];
	const replies = new Map<string, Comment[]>();
	for (const comment of comments) {
		if (comment.parent === "") starts.push(comment);
		else {
			const list = replies.get(comment.parent) ?? [];
			list.push(comment);
			replies.set(comment.parent, list);
		}
	}
	return starts.map((start) => ({ start, replies: replies.get(start.comment) ?? [] }));
}

// Files.entry has no hidden flag. Match pi.files 1.11's hidden-names policy for each component,
// including project dotfiles that are visible in a normal FolderListing.
const projectNames = new Set([
    ".gitignore", ".gitattributes", ".gitmodules", ".mailmap", ".github", ".gitlab", ".gitlab-ci.yml", ".pi",
    ".editorconfig", ".prettierignore", ".eslintignore", ".stylelintignore", ".markdownlint.json", ".browserslistrc", ".babelrc",
    ".npmrc", ".nvmrc", ".node-version", ".python-version", ".ruby-version", ".tool-versions", ".dockerignore",
    ".devcontainer", ".husky", ".pre-commit-config.yaml", ".env",
]);
function hiddenName(name: string) {
	if (/^(thumbs\.db|desktop\.ini)$/i.test(name)) return true;
	return name.startsWith(".") && !projectNames.has(name) && !/^\.(env\.|prettierrc|eslintrc|stylelintrc)/.test(name);
}

/** Count visible thread starts once, regardless of reply count or source vs. Git anchor roots. */
export function threadedPaths(
	comments: readonly Comment[],
	machine: Comment["anchor"]["machine"],
	folder: string,
	hidden: boolean,
) {
	const counts = new Map<string, number>();
	for (const { parent, anchor } of comments) {
		if (parent || anchor.machine !== machine) continue;
		const path = appendedPath(anchor.root, anchor.path);
		if (!path) continue;
		const names = pathBelow(folder, path);
		if (!names?.length || (!hidden && names.some(hiddenName))) continue;
		counts.set(path, (counts.get(path) ?? 0) + 1);
	}
	return counts;
}

/** Where `threads` (a file's) show among `rows` (see the file's head). */
export function placeThreads(rows: readonly DiffRow[], threads: readonly Thread[]): Placed {
	const at = new Map<number, Thread[]>();
	const outdated: Thread[] = [];
	for (const thread of threads) {
		const row = rowOf(rows, thread.start.anchor);
		if (row === undefined) {
			outdated.push(thread);
			continue;
		}
		const list = at.get(row) ?? [];
		list.push(thread);
		at.set(row, list);
	}
	return { at, outdated };
}

/** The threads of a repository, by file. */
export function threadsByFile(
	comments: readonly Comment[],
	root: string,
	machine: Comment["anchor"]["machine"],
): ReadonlyMap<string, readonly Thread[]> {
	const byFile = new Map<string, Thread[]>();
	const here = comments.filter(
		({ anchor }) =>
			!anchor.region && anchor.machine === machine && (anchor.root === root || anchor.range.from === "source"),
	);
	for (const thread of threadsOf(here)) {
		const a = thread.start.anchor;
		const full = appendedPath(a.root, a.path);
		const path = full && pathBelow(root, full)?.join("/");
		if (!path) continue;
		const list = byFile.get(path) ?? [];
		list.push(thread);
		byFile.set(path, list);
	}
	return byFile;
}
