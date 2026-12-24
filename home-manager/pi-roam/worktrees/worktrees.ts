import {
	arr,
	bool,
	FolderPath,
	method,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { sessionsPlugin } from "./plugin.ts";

const Repository = obj({
	root: FolderPath,
	prefix: str(),
	current: str(),
	head: str(),
	branches: arr(obj({ name: str(), commit: str(), path: str() })),
});
export type Repository = Static<typeof Repository>;

const Plan = obj({
	mode: oneOf("new", "existing", "share"),
	branch: str({ min: 1, max: 512 }),
	base: str({ max: 512 }),
	commit: str({ min: 40, max: 64 }),
	root: FolderPath,
	path: str(),
	id: str({ pattern: "^[a-f0-9]{12}$" }),
});
export type Plan = Static<typeof Plan>;

export const Worktrees = sessionsPlugin.remote("worktrees", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		branch: method(obj({ folder: FolderPath }), str()),
		inspect: method(obj({ folder: FolderPath }), Repository),
		prepare: method(obj({ folder: FolderPath, plan: Plan }), FolderPath),
	},
});

export const PromptFields = { id: str(), branch: str(), root: str(), ignored: bool(), changes: bool() };
export const CleanupPrompt = obj(PromptFields);
export const Decision = { id: str(), force: bool() };
export const WorktreeCleanup = sessionsPlugin.remote("worktree-cleanup", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { pending: arr(CleanupPrompt) },
	methods: { decide: method(obj(Decision)) },
});
