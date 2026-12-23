// The server's target lookup: only the session's agent with Work on this
// machine here may ask for the selected container target.

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type Admission,
	type AdmitSelf,
	allow,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { ContainerMachine, type ContainerMachineId } from "./contract.ts";
import { type ContainerTarget, ContainerTargets } from "./target-contract.ts";

/** Server callback must get configuration itself and return the current target. */
export function serveTargets(
	host: FacetHost<PiRoamPrincipal>,
	target: (machine: ContainerMachineId, context: Context) => Promise<ContainerTarget>,
): void {
	host.serve(ContainerTargets, ({ machine }) => ({ target: (ctx) => target(machine, ctx) }), { admit: admitWorking });
}

const denied: Admission<never> = deny("container: not an agent working on this machine here");
const admitted: Admission<Record<string, never>> = allow({});
function admitWorking(
	{ workspace, machine }: { readonly workspace: WorkspaceId; readonly machine: ContainerMachineId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "agent") return constant(denied);
	const answers = givesTo(self, workspace, caller);
	return self.derive([answers], ([values]) => {
		const answer = Object.hasOwn(values, machine) ? values[machine] : undefined;
		return answer?.kind === ContainerMachine.name && machineAvailable(caller, answer) ? admitted : denied;
	});
}
