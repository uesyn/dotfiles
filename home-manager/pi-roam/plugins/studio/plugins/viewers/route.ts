import {
	appendedPath,
	checkValue,
	FolderPath,
	pathBelow,
	pathSegments,
	segmentsPath,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import type { Resource } from "../../review-sdk/contract.web.ts";

// An untracked subtree may itself contain lazy folders. Follow only strict
// descendants returned by the authorized listing, never arbitrary URL prefixes.
export async function resolveChange<T extends { path: string }>(
	path: string,
	list: (folder?: string) => Promise<{ files: readonly T[]; folders: readonly { path: string }[] }>,
): Promise<T | undefined> {
	let prefix = "";
	for (;;) {
		const rows = await list(prefix ? prefix.slice(0, -1) : undefined);
		const file = rows.files.find((f) => f.path === path);
		if (file) return file;
		const child = rows.folders.find((f) => f.path.startsWith(prefix) && path.startsWith(f.path + "/"));
		if (!child) return;
		prefix = child.path + "/";
	}
}

// A route segment cannot contain either separator, even when the router URL-encodes it.
// Keep simple comparisons and previously saved raw JSON links readable.
function comparisonSegment(from: string, to: string, path: string) {
	const json = JSON.stringify([from, to, path]);
	return /[/\\]/.test(json) ? "~" + json.replaceAll("%", "%25").replaceAll("/", "%2F").replaceAll("\\", "%5C") : json;
}

// Only identity travels in a route, never patch bytes, credentials, comments or draft text.
export const route: RouteShape<Resource | undefined> = {
	format: (r) =>
		!r
			? []
			: r.kind === "file"
				? [r.kind, r.machine, ...pathSegments(r.path)]
				: [r.kind, r.machine, comparisonSegment(r.range.from, r.range.to, r.path), ...pathSegments(r.root)],
	parse(parts) {
		if (!parts.length) return { value: undefined, inner: [] };
		const [kind, id, ...rest] = parts;
		if (checkValue(MachineId, id) !== undefined) return undefined;
		const machine = id as MachineId;
		if (kind === "file") {
			const path = segmentsPath(rest);
			return path && checkValue(FolderPath, path) === undefined
				? { value: { kind, machine, path }, inner: [] }
				: undefined;
		}
		if (kind !== "diff" || !rest.length || rest[0].length > 90000) return undefined;
		const root = segmentsPath(rest.slice(1));
		if (!root || checkValue(FolderPath, root) !== undefined) return undefined;
		let tuple: unknown;
		try {
			tuple = JSON.parse(rest[0].startsWith("~") ? decodeURIComponent(rest[0].slice(1)) : rest[0]);
		} catch {
			return undefined;
		}
		if (!Array.isArray(tuple) || tuple.length !== 3) return undefined;
		const [from, to, path] = tuple;
		if (
			checkValue(VcsRange, { from, to }) !== undefined ||
			typeof path !== "string" ||
			!path ||
			path.length > 4096 ||
			path.includes("\0")
		)
			return undefined;
		// Repo paths use '/' even on Windows. Reject dot components, aliases and escapes.
		const full = appendedPath(root, path);
		if (!full || pathBelow(root, full)?.join("/") !== path) return undefined;
		return { value: { kind, machine, root: root as FolderPath, range: { from, to }, path }, inner: [] };
	},
};
