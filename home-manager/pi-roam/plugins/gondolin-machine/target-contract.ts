// Worker/server shared remote contract. Admission is implemented in targets.ts.
import { method, obj, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { GondolinMachineId } from "./contract.ts";
import { gondolinPlugin } from "./plugin.ts";
export const GondolinTarget = obj({ socketPath: str(), daemonPath: str() });
export type GondolinTarget = Static<typeof GondolinTarget>;
const MachineId = str<GondolinMachineId>();
export const GondolinTargets = gondolinPlugin.remote("targets", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { target: method(undefined, GondolinTarget) },
});
