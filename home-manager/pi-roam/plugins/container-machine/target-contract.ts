// Worker/server shared remote contract. Admission is implemented in targets.ts.

import { method, obj, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ContainerMachineId } from "./contract.ts";
import { LocalConfig } from "./contract.ts";
import { containerPlugin } from "./plugin.ts";
export const ContainerTarget = LocalConfig;
export type ContainerTarget = Static<typeof ContainerTarget>;
const MachineId = str<ContainerMachineId>();
export const ContainerTargets = containerPlugin.remote("targets", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { target: method(undefined, ContainerTarget) },
});
