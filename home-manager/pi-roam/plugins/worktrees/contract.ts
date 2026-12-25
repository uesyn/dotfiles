import {
	arr,
	bool,
	FolderPath,
	method,
	nullable,
	obj,
	oneOf,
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
		start: "Start session",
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
	rows: arr(obj({ ...identity, main: bool(), locked: bool(), inUse: bool(), dirty: bool() })),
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
export const Worktrees = worktrees.remote("git", {
	version: 2,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		source: method(obj({ folder: FolderPath }), nullable(Source)),
		inspect: method(obj({ folder: FolderPath }), Repository),
		create: method(obj({ folder: FolderPath, plan: Plan }), obj({ folder: FolderPath, target: Target })),
		select: method(obj({ folder: FolderPath, target: Target }), FolderPath),
		remove: method(obj({ folder: FolderPath, target: Target })),
	},
});
