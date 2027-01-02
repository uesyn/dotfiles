import {
	arr,
	bool,
	EpochMs,
	FolderPath,
	nul,
	TypedPath,
	MessageSchema,
	method,
	nullable,
	obj,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

import { worktreeSessionPlugin as worktrees } from "./plugin.ts";
export { messages } from "./messages.ts";

const TargetInput = obj({ root: TypedPath, branch: str(), head: str() });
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
	root: TypedPath,
});
export type Plan = Static<typeof Plan>;
const archivedSession = obj({ session: WorkspaceId, archivedAt: EpochMs });
export const Archive = worktrees.remote("archive", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		location: method(archivedSession, nullable(Location)),
		remove: method(archivedSession, nul()),
	},
});
const sessionFolder = { session: WorkspaceId, folder: TypedPath, archivedAt: opt(EpochMs) };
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
	version: 10,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		impact: method(obj(sessionFolder), Impact),
		deleteWithTree: method(
			obj({
				...sessionFolder,
				target: TargetInput,
				main: TypedPath,
				deleteMergedInto: opt(str({ min: 1 })),
			}),
			nullable(MessageSchema),
		),
		source: method(obj({ folder: TypedPath }), nullable(Source)),
		create: method(obj({ folder: TypedPath, plan: Plan }), obj({ folder: FolderPath, target: Target })),
		select: method(obj({ folder: TypedPath, target: TargetInput }), FolderPath),
	},
});
