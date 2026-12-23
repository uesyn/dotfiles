import { type Context, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	MachineHosts,
	machineGone,
	machineStatus,
	reconnectMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { ContainerMachine, type ContainerMachineId, Discovery, LocalConfig } from "./contract.ts";
import { containerPlugin } from "./plugin.ts";
import { list, verify } from "./runtime.ts";
import { connectMachine, containerConnector } from "./server-connector.ts";
import { serveTargets } from "./targets.ts";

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
				const test = await connectMachine(config, "test", ctx);
				await test.close();
				return null;
			},
		}),
		{ admit: admitOwner },
	);
	let lookup: ((machine: ContainerMachineId, ctx: Context) => Promise<LocalConfig>) | undefined;
	const configFor = async (machine: ContainerMachineId, ctx: Context) => {
		if (!lookup) throw new Error("Container settings unavailable");
		return lookup(machine, ctx);
	};
	contribute(host, containerPlugin.id("connector"), (part) => {
		const store = part.get(Settings["~owner"].Store, {});
		part.open(
			async () => {
				lookup = async (machine, ctx) => {
					const stored = await store.values.get(machine, ctx);
					if (!stored) throw new Error("Container machine no longer available");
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
			const settings = Settings.at(self, thing);
			return {
				status: machineStatus(self, thing),
				config: () => settings.value,
				configure: async (config, ctx) => {
					if (
						caller.kind !== "person" ||
						!(await ctx.get(OwnerAccess, { callerKey: callerKey({ ...caller, name: "" }) })).owner.value
					)
						throw new Error("Pi owner required");
					await verify(config, ctx.abortSignal);
					await settings.update(() => config, ctx);
					await reconnectMachine(thing, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			if (
				by.kind !== "person" ||
				!(await ctx.get(OwnerAccess, { callerKey: callerKey({ ...by, name: "" }) })).owner.value
			)
				throw new Error("Pi owner required");
			await verify(input, ctx.abortSignal);
			await Settings.start(thing, input, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
		},
	});
});
