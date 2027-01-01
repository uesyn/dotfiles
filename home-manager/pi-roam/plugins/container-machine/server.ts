import { callerKeyOf, type Context, contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { admitOwner, OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	MachineHosts,
	machineGone,
	machineStatus,
	reconnectMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { ContainerMachine, type ContainerMachineId, Discovery, LocalConfig } from "./contract.ts";
import { containerError, messages } from "./messages.ts";
import { containerPlugin } from "./plugin.ts";
import { list } from "./runtime.ts";
import { containerConnector, placeConfig } from "./server-connector.ts";
import { serveTargets } from "./targets.ts";

function requireOwner(owner: boolean) {
	if (!owner)
		throw forbidden("Only a Pi owner can manage container machines.", { message: messages.message("ownerOnly") });
}

const Settings = containerPlugin.thingValue(ContainerMachine, "settings", {
	version: 1,
	schema: LocalConfig,
	empty: { runtime: "docker", id: "unset", created: "unset", user: "", cwd: "/" } as LocalConfig,
});
export default defineFacet((host) => {
	host.serve(
		Discovery,
		() => ({
			list: (runtime, ctx) => list(runtime, ctx.abortSignal),
			test: async (config, ctx) => {
				await placeConfig(config, ctx);
				return null;
			},
		}),
		{ admit: admitOwner },
	);
	let lookup: ((machine: ContainerMachineId, ctx: Context) => Promise<LocalConfig>) | undefined;
	const configFor = async (machine: ContainerMachineId, ctx: Context) => {
		if (!lookup) throw containerError(messages.message("settingsUnavailable"));
		return lookup(machine, ctx);
	};
	contribute(host, containerPlugin.id("connector"), (part) => {
		const store = part.get(Settings["~owner"].Store, {});
		part.open(
			async () => {
				lookup = async (machine, ctx) => {
					const stored = await store.values.get(machine, ctx);
					if (!stored) throw containerError(messages.message("machineGone"));
					return stored.value as LocalConfig;
				};
			},
			async () => {
				lookup = undefined;
			},
		);
		part.contribute(MachineHosts, containerConnector(configFor));
	});
	serveTargets(host, configFor);
	thingServer(host, ContainerMachine, {
		values: [Settings],
		policy: { restrict: {} },
		implement: ({ thing, self, caller }) => {
			const { owner } = self.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
			const settings = Settings.at(self, thing);
			return {
				status: machineStatus(self, thing),
				config: () => self.derive([owner, settings.value], ([allowed, config]) => (allowed ? config : null)),
				configure: async (config, ctx) => {
					requireOwner(owner.value);
					const placed = await placeConfig(config, ctx);
					requireOwner(owner.value);
					await settings.update(() => placed, ctx);
					await reconnectMachine(thing, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const access = by.kind === "person" ? await ctx.get(OwnerAccess, { callerKey: callerKeyOf(by) }) : undefined;
			requireOwner(access?.owner.value === true);
			const placed = await placeConfig(input, ctx);
			requireOwner(access?.owner.value === true);
			await Settings.start(thing, placed, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
		},
	});
});
