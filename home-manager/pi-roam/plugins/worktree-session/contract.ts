import {
	arr,
	bool,
	FolderPath,
	method,
	nullable,
	obj,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

import { worktreeSessionPlugin as worktrees } from "./plugin.ts";
export const messages = worktrees.messages({
	en: {
		newSession: "New session with worktree…",
		start: "Start session",
		deleteSession: "Delete with worktree…",
		error: (reason: string) => `Worktrees: ${reason}`,
	},
});

const Target = obj({ root: FolderPath, branch: str(), head: str() });
export type Target = Static<typeof Target>;
const Source = obj({
	root: FolderPath,
	current: str(),
	head: str(),
	branches: arr(obj({ name: str(), commit: str() })),
});
export type Source = Static<typeof Source>;
const Plan = obj({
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
	inUse: bool(),
	sessions: arr(str()),
	archives: arr(str()),
});
export type Impact = Static<typeof Impact>;
export const Worktrees = worktrees.remote("git", {
	version: 7,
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
				deleteMergedInto: opt(str({ min: 1 })),
			}),
			nullable(str()),
		),
		source: method(obj({ folder: FolderPath }), nullable(Source)),
		create: method(obj({ folder: FolderPath, plan: Plan }), obj({ folder: FolderPath, target: Target })),
		select: method(obj({ folder: FolderPath, target: Target }), FolderPath),
	},
});
