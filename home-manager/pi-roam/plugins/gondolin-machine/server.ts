import { callerKeyOf, type Context, contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	MachineHosts,
	machineGone,
	machineStatus,
	reconnectMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { DEFAULT_CONFIG, GondolinMachine, type GondolinMachineId, LocalConfig, type VmState } from "./contract.ts";
import { GondolinManager, type GondolinTarget } from "./manager.ts";
import { gondolinPlugin } from "./plugin.ts";
import { gondolinConnector } from "./server-connector.ts";
import { serveTargets } from "./targets.ts";
// @ts-expect-error -- the shared JavaScript substrate has no declarations yet
import { validateNetworkPolicy } from "./src/config.js";

function requireOwner(owner: boolean) {
	if (!owner) throw forbidden("Only a Pi owner can manage Gondolin machines.");
}

/** Per-machine, non-secret settings; retired with the thing. */
export const LocalSettings = gondolinPlugin.thingValue(GondolinMachine, "settings", {
	version: 1,
	schema: LocalConfig,
	empty: DEFAULT_CONFIG,
});

/** Live VM lifecycle, shared by the machine's settings and manager. */
const VmStates = gondolinPlugin.registry<Readonly<Record<string, VmState>>, Readonly<Record<string, VmState>>>(
	"vm-states",
	{ version: 1 },
);

/** Serializes the entire read/start and update/stop sequence for each machine. */
export class MachineSerial {
	private readonly pending = new Map<GondolinMachineId, Promise<unknown>>();
	private readonly deleted = new Set<GondolinMachineId>();
	async run<T>(machine: GondolinMachineId, action: () => Promise<T>): Promise<T> {
		const prior = this.pending.get(machine);
		const next = (prior ? prior.catch(() => undefined) : Promise.resolve()).then(action);
		this.pending.set(machine, next);
		try {
			return await next;
		} finally {
			if (this.pending.get(machine) === next) this.pending.delete(machine);
		}
	}
	assertPresent(machine: GondolinMachineId): void {
		if (this.deleted.has(machine)) throw new Error("Gondolin machine was deleted");
	}
	markDeleted(machine: GondolinMachineId): void {
		this.deleted.add(machine);
	}
	markMade(machine: GondolinMachineId): void {
		this.deleted.delete(machine);
	}
}

export default defineFacet((host) => {
	let activeManager: GondolinManager | undefined;
	host.serve(VmStates, { compose: ([first]) => first?.value ?? {} });
	const serial = new MachineSerial();
	// A contribution holds the store reference for its lifetime. The lookup uses
	// keyed.get rather than at(): the latter pins a key and is factory-only.
	let readConfig: ((machine: GondolinMachineId, ctx: Context) => Promise<LocalConfig>) | undefined;
	const configFor = async (machine: GondolinMachineId, ctx: Context): Promise<LocalConfig> => {
		if (!readConfig) throw new Error("Gondolin configuration store is unavailable");
		return readConfig(machine, ctx);
	};
	const targetFor = (machine: GondolinMachineId, ctx: Context): Promise<GondolinTarget> =>
		serial.run(machine, async () => {
			serial.assertPresent(machine);
			if (ctx.abortSignal?.aborted) throw new Error("Gondolin connection aborted");
			const config = await configFor(machine, ctx);
			if (ctx.abortSignal?.aborted) throw new Error("Gondolin connection aborted");
			if (!activeManager) throw new Error("Gondolin manager is unavailable");
			if (activeManager.state(machine) !== "running")
				throw new Error("VM is stopped; start it in the machine settings");
			return activeManager.target(machine, config);
		});
	contribute(host, gondolinPlugin.id("connector"), (part) => {
		const states = part.writable<Readonly<Record<string, VmState>>>({});
		part.contribute(VmStates, states);
		const manager = new GondolinManager((machine, state) => states.set({ ...states.value, [machine]: state }));
		const store = part.get(LocalSettings["~owner"].Store, {});
		part.open(
			async () => {
				activeManager = manager;
				readConfig = async (machine, ctx) => {
					const stored = await store.values.get(machine, ctx);
					// Keyed get returns undefined when the stored value equals its initial
					// value: an unchanged first write need not create a document. This is
					// the same initial value that LocalSettings.at() exposes for the kind.
					// The machine admission and the deletion tombstone guard its lifetime.
					return stored ? (stored.value as LocalConfig) : DEFAULT_CONFIG;
				};
				return manager;
			},
			async (value) => {
				if (activeManager === value) {
					activeManager = undefined;
					readConfig = undefined;
				}
				await value.close();
			},
		);
		part.contribute(MachineHosts, gondolinConnector(manager, configFor, targetFor));
	});
	serveTargets(host, targetFor);
	thingServer(host, GondolinMachine, {
		values: [LocalSettings],
		policy: { restrict: {} },
		implement: ({ thing, self, caller }) => {
			const { owner } = self.get(OwnerAccess, { callerKey: callerKeyOf(caller) });
			const settings = LocalSettings.at(self, thing);
			const states = self.registry(VmStates);
			return {
				status: machineStatus(self, thing),
				vmState: () => self.derive([states], ([current]) => current[thing] ?? "stopped"),
				config: () => self.derive([owner, settings.value], ([allowed, config]) => (allowed ? config : null)),
				configure: async (config, ctx) => {
					return serial.run(thing, async () => {
						requireOwner(owner.value);
						serial.assertPresent(thing);
						if (!activeManager) throw new Error("Gondolin manager is unavailable");
						if (activeManager.state(thing) !== "stopped")
							throw new Error("Stop the VM before changing its settings");
						validateNetworkPolicy(config.networkPolicy);
						await settings.update(() => config, ctx);
						return null;
					});
				},
				start: async (ctx) =>
					serial.run(thing, async () => {
						requireOwner(owner.value);
						serial.assertPresent(thing);
						if (!activeManager) throw new Error("Gondolin manager is unavailable");
						const config = await configFor(thing, ctx);
						await activeManager.target(thing, config);
						await reconnectMachine(thing, ctx);
						return null;
					}),
				stop: async (ctx) =>
					serial.run(thing, async () => {
						requireOwner(owner.value);
						serial.assertPresent(thing);
						if (!activeManager) throw new Error("Gondolin manager is unavailable");
						await activeManager.stop(thing);
						await reconnectMachine(thing, ctx);
						return null;
					}),
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			await serial.run(thing, async () => {
				requireOwner(
					by.kind === "person" && (await ctx.get(OwnerAccess, { callerKey: callerKeyOf(by) })).owner.value,
				);
				validateNetworkPolicy(input.networkPolicy);
				await LocalSettings.start(thing, input, ctx);
				serial.markMade(thing);
			});
		},
		deleted: async (thing, ctx) => {
			await serial.run(thing, async () => {
				// Refuse an already-admitted lookup queued behind deletion, including
				// the interval before thingServer retires the stored settings.
				serial.markDeleted(thing);
				await activeManager?.stop(thing);
				await machineGone(thing, ctx);
			});
		},
	});
});
