import {
	arr,
	bool,
	FolderPath,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

import { worktreesPlugin as worktrees } from "./plugin.ts";
export const messages = worktrees.messages({
	en: {
		title: "Worktrees",
		newSession: "New session with worktree…",
		start: "Start session",
		deleteSession: "Delete with worktree…",
		error: (reason: string) => `Worktrees: ${reason}`,
	},
});

const identity = { root: FolderPath, branch: str(), head: str() };
const Target = obj(identity);
export type Target = Static<typeof Target>;
const source = {
	root: FolderPath,
	prefix: str(),
	current: str(),
	head: str(),
	branches: arr(obj({ name: str(), commit: str(), taken: bool() })),
};
const Source = obj(source);
export type Source = Static<typeof Source>;
const Repository = obj({
	...source,
	rows: arr(
		obj({ ...identity, main: bool(), locked: bool(), inUse: bool(), dirty: bool(), mergedInto: nullable(str()) }),
	),
});
export type Repository = Static<typeof Repository>;
const Plan = obj({
	mode: oneOf("new", "existing"),
	branch: str({ min: 1, max: 512 }),
	base: str({ max: 512 }),
	commit: str({ min: 40, max: 64 }),
	root: FolderPath,
});
export type Plan = Static<typeof Plan>;
const sessionFolder = { session: WorkspaceId, folder: FolderPath };
const Impact = obj({
	target: Target,
	main: FolderPath,
	mergedInto: nullable(str()),
	changes: arr(str()),
	snapshot: str(),
	inUse: bool(),
	sessions: arr(str()),
	archives: arr(str()),
});
export type Impact = Static<typeof Impact>;
export const Worktrees = worktrees.remote("git", {
	version: 4,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		impact: method(obj(sessionFolder), Impact),
		deleteWithTree: method(
			obj({
				...sessionFolder,
				target: Target,
				main: FolderPath,
				snapshot: str(),
				discard: opt(str()),
				deleteMergedInto: opt(str({ min: 1 })),
			}),
			nullable(str()),
		),
		source: method(obj({ folder: FolderPath }), nullable(Source)),
		inspect: method(obj({ folder: FolderPath }), Repository),
		create: method(obj({ folder: FolderPath, plan: Plan }), obj({ folder: FolderPath, target: Target })),
		select: method(obj({ folder: FolderPath, target: Target }), FolderPath),
		remove: method(obj({ folder: FolderPath, target: Target, deleteMergedInto: opt(str({ min: 1 })) })),
	},
});
