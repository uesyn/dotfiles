import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { chord, remoteUploadsDir } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { GondolinMachine, type GondolinMachineId } from "./contract.ts";
import { gondolinPlugin } from "./plugin.ts";
import { GondolinTargets } from "./target-contract.ts";
import { WorkerConnections } from "./worker-connections.ts";

export default defineFacet((host, self) => {
	thingHarness(self, GondolinMachine);
	contribute(host, gondolinPlugin.id("envs"), (part) => {
		const connections = part.open(
			async () =>
				new WorkerConnections((machine, workspace, context) =>
					chord(async (ctx) => (await ctx.get(GondolinTargets, { workspace, machine })).target(ctx), context),
				),
			(value) => value.close(),
		);
		part.contribute(MachineEnvs, [
			{
				kind: GondolinMachine.name,
				env: (machine, workspace, location, context) =>
					connections.value.env(machine as GondolinMachineId, workspace, location, context),
				process: (machine, workspace, location, options, context) =>
					connections.value.process(machine as GondolinMachineId, workspace, location, options, context),
				fetch: (machine, workspace, input, init, context) =>
					connections.value.fetch(machine as GondolinMachineId, workspace, input, init, context),
				uploads: async (machine, workspace, context) =>
					remoteUploadsDir(await connections.value.info(machine as GondolinMachineId, workspace, context)),
			},
		]);
	});
});
