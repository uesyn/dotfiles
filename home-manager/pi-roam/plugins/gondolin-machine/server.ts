import { isDeepStrictEqual } from "node:util";
import { callerKeyOf, type Context, contribute, defineFacet, forbidden, PluginError } from "@earendil-works/pi-roam/v1";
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
import { messages, problem } from "./messages.ts";
import { PolicyError, validatePolicy } from "./network/policy.js";

function validateNetworkPolicy(policy: LocalConfig["networkPolicy"]) {
	try {
		validatePolicy(policy);
	} catch (error) {
		if (error instanceof PolicyError) throw problem(messages.message(error.code));
		throw error;
	}
}

// VM runtime exceptions are diagnostics, not messages to send across the link.
function runtimeFailure(error: unknown, key: "startFailure" | "stopFailed"): never {
	if (error instanceof PluginError) throw error;
	throw Object.assign(problem(messages.message(key)), { cause: error });
}

function requireOwner(owner: boolean) {
	if (!owner) throw forbidden(messages.in(undefined)("ownerOnly"), { message: messages.message("ownerOnly") });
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
			// Admission rejects new calls once removed (target §22). All method
			// handlers enqueue synchronously; keep the guard through the last queued call.
			if (this.pending.get(machine) === next) {
				this.pending.delete(machine);
				this.deleted.delete(machine);
			}
		}
	}
	assertPresent(machine: GondolinMachineId): void {
		if (this.deleted.has(machine)) throw problem(messages.message("deleted"));
	}
	markDeleted(machine: GondolinMachineId): void {
		this.deleted.add(machine);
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
		if (!readConfig) throw problem(messages.message("storeUnavailable"));
		return readConfig(machine, ctx);
	};
	const targetFor = (machine: GondolinMachineId, ctx: Context): Promise<GondolinTarget> =>
		serial.run(machine, async () => {
			serial.assertPresent(machine);
			if (ctx.abortSignal?.aborted) throw problem(messages.message("aborted"));
			const config = await configFor(machine, ctx);
			if (ctx.abortSignal?.aborted) throw problem(messages.message("aborted"));
			if (!activeManager) throw problem(messages.message("managerUnavailable"));
			if (activeManager.state(machine) !== "running")
				throw problem(messages.message("mustStart"));
			return activeManager.target(machine, config);
		});
	contribute(host, gondolinPlugin.id("connector"), (part) => {
		const states = part.writable<Readonly<Record<string, VmState>>>({});
		part.contribute(VmStates, states);
		const manager = new GondolinManager((machine, state) => {
			const next = { ...states.value };
			if (state === "stopped") delete next[machine];
			else next[machine] = state;
			states.set(next);
		});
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
			const configure = (config: LocalConfig, ctx: Parameters<typeof settings.update>[1], expected?: LocalConfig) =>
				serial.run(thing, async () => {
					requireOwner(owner.value);
					serial.assertPresent(thing);
					if (!activeManager) throw problem(messages.message("managerUnavailable"));
					if (activeManager.state(thing) !== "stopped") throw problem(messages.message("mustStop"));
					validateNetworkPolicy(config.networkPolicy);
					await settings.update((current) => {
						if (expected && !isDeepStrictEqual(current, expected)) throw problem(messages.message("settingsChanged"));
						return config;
					}, ctx);
					return null;
				});
			return {
				status: machineStatus(self, thing),
				vmState: () => self.derive([states], ([current]) => current[thing] ?? "stopped"),
				config: () => self.derive([owner, settings.value], ([allowed, config]) => (allowed ? config : null)),
				configure: (config, ctx) => configure(config, ctx),
				configureIfCurrent: ({ expected, config }, ctx) => configure(config, ctx, expected),
				start: async (ctx) =>
					serial.run(thing, async () => {
						requireOwner(owner.value);
						serial.assertPresent(thing);
						if (!activeManager) throw problem(messages.message("managerUnavailable"));
						const config = await configFor(thing, ctx);
						await activeManager.target(thing, config).catch((error) => runtimeFailure(error, "startFailure"));
						await reconnectMachine(thing, ctx);
						return null;
					}),
				stop: async (ctx) =>
					serial.run(thing, async () => {
						requireOwner(owner.value);
						serial.assertPresent(thing);
						if (!activeManager) throw problem(messages.message("managerUnavailable"));
						await activeManager.stop(thing).catch((error) => runtimeFailure(error, "stopFailed"));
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
