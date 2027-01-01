import { findSession } from "@earendil-works/gondolin";
import { piEnvDaemons } from "@earendil-works/pi-roam/v1/server";
import type { GondolinMachineId, LocalConfig, VmState } from "./contract.ts";
import { messages, problem } from "./messages.ts";
// @ts-expect-error -- the JavaScript substrate has no declarations yet
import { LocalVm } from "./src/local-vm.js";

export type GondolinTarget = { readonly socketPath: string; readonly daemonPath: string };
type Vm = { start(): Promise<{ readonly id: string }>; close(): Promise<void> };
type Session = { readonly alive: boolean; readonly socketPath: string } | null;
type Entry = { readonly config: string; readonly vm: Vm; readonly target: Promise<GondolinTarget>; id?: string; socketPath?: string; timer?: ReturnType<typeof setTimeout>; lookup?: Promise<Session> };
type ManagerOptions = {
	createVm?: (config: LocalConfig) => Vm;
	findSession?: (id: string) => Promise<Session>;
	monitorIntervalMs?: number;
	sessionTimeoutMs?: number;
};

/** Owns each VM until its shutdown succeeds, even when cleanup fails. */
export class GondolinManager {
	private readonly entries = new Map<GondolinMachineId, Entry>();
	private readonly pending = new Map<GondolinMachineId, Promise<unknown>>();
	private closing = false;
	private closed?: Promise<void>;
	private readonly states = new Map<GondolinMachineId, VmState>();
	private readonly onState: (machine: GondolinMachineId, state: VmState) => void;
	private readonly createVm: (config: LocalConfig) => Vm;
	private readonly findSession: (id: string) => Promise<Session>;
	private readonly monitorIntervalMs: number;
	private readonly sessionTimeoutMs: number;
	constructor(onState: (machine: GondolinMachineId, state: VmState) => void = () => {}, options: ManagerOptions = {}) {
		this.onState = onState;
		this.findSession = options.findSession ?? findSession;
		this.monitorIntervalMs = options.monitorIntervalMs ?? 5000;
		this.sessionTimeoutMs = options.sessionTimeoutMs ?? 2000;
		this.createVm = options.createVm ?? ((config) => {
			const arch = process.arch;
			if (arch !== "x64" && arch !== "arm64") throw problem(messages.message("noDaemon", arch));
			const binary = piEnvDaemons().for({ platform: "linux", arch });
			if (!binary) throw problem(messages.message("noDaemon", arch));
			return new LocalVm({ ...config, piEnvPath: binary }) as Vm;
		});
	}
	state(machine: GondolinMachineId): VmState { return this.states.get(machine) ?? "stopped"; }
	private setState(machine: GondolinMachineId, state: VmState): void {
		if (this.state(machine) === state) return;
		if (state === "stopped") this.states.delete(machine);
		else this.states.set(machine, state);
		this.onState(machine, state);
	}
	private cancelMonitor(entry: Entry): void {
		if (entry.timer) clearTimeout(entry.timer);
		entry.timer = undefined;
	}
	private monitor(machine: GondolinMachineId, entry: Entry): void {
		if (this.closing || this.entries.get(machine) !== entry) return;
		entry.timer = setTimeout(() => {
			entry.timer = undefined;
			void this.serial(machine, () => this.checkEntry(machine, entry))
				.catch(() => { /* A failed check is retried; it cannot imply a stopped VM. */ })
				.finally(() => this.monitor(machine, entry));
		}, this.monitorIntervalMs);
		entry.timer.unref?.();
	}
	private async lookupSession(id: string, entry?: Entry): Promise<Session> {
		// Reuse a stuck lookup rather than accumulating one unresolved operation per poll.
		const lookup = entry?.lookup ?? Promise.resolve().then(() => this.findSession(id));
		if (entry && !entry.lookup) {
			entry.lookup = lookup;
			void lookup.then(() => { if (entry.lookup === lookup) entry.lookup = undefined; }, () => { if (entry.lookup === lookup) entry.lookup = undefined; });
		}
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([
				lookup,
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Gondolin session lookup timed out")), this.sessionTimeoutMs);
				}),
			]);
		} finally { if (timer) clearTimeout(timer); }
	}
	// Session IPC unavailability does not prove VM termination. Never call close or
	// replace the VM on that evidence; leave settings locked until cleanup succeeds.
	private async checkEntry(machine: GondolinMachineId, entry: Entry): Promise<boolean> {
		if (this.closing || this.entries.get(machine) !== entry || !entry.id || !entry.socketPath) return false;
		let healthy = false;
		try {
			const session = await this.lookupSession(entry.id, entry);
			healthy = !!session?.alive && session.socketPath === entry.socketPath;
		} catch { /* unavailable means unknown, not stopped */ }
		if (this.closing || this.entries.get(machine) !== entry) return false;
		const state = this.state(machine);
		if (state === "running" || state === "unknown") this.setState(machine, healthy ? "running" : "unknown");
		return healthy;
	}

	async target(machine: GondolinMachineId, config: LocalConfig): Promise<GondolinTarget> {
		return this.serial(machine, async () => {
			if (this.closing) throw problem(messages.message("managerClosed"));
			const signature = JSON.stringify(config);
			const current = this.entries.get(machine);
			if (current?.config === signature && this.state(machine) === "running") {
				if (!await this.checkEntry(machine, current)) throw problem(messages.message("sessionUnknown"));
				return current.target;
			}
			if (current) throw problem(messages.message("stopFirst"));
			if (this.state(machine) !== "stopped") throw problem(messages.message("notStopped"));
			this.setState(machine, "starting");
			let vm: Vm;
			try { vm = this.createVm(config); }
			catch (error) { this.setState(machine, "stopped"); throw error; }
			const entry: Entry = { config: signature, vm, target: Promise.resolve({ socketPath: "", daemonPath: "" }) };
			const target = (async (): Promise<GondolinTarget> => {
				const running = await vm.start();
				entry.id = running.id;
				const session = await this.lookupSession(running.id);
				if (!session?.alive) throw problem(messages.message("ipcUnavailable"));
				entry.socketPath = session.socketPath;
				return { socketPath: session.socketPath, daemonPath: "/tmp/pi-env" };
			})();
			// Keep the entry before waiting: failure to clean up must retain ownership.
			Object.assign(entry, { target });
			this.entries.set(machine, entry);
			try {
				const result = await target;
				if (this.closing) throw problem(messages.message("managerClosed"));
				this.setState(machine, "running");
				this.monitor(machine, entry);
				return result;
			} catch (error) {
				try { await vm.close(); }
				catch (closeError) {
					this.setState(machine, "stop_failed");
					throw new AggregateError([error, closeError], "VM startup and cleanup failed");
				}
				if (this.entries.get(machine) === entry) this.entries.delete(machine);
				this.setState(machine, "stopped");
				throw error;
			}
		});
	}

	async stop(machine: GondolinMachineId): Promise<void> {
		await this.serial(machine, async () => {
			if (this.closing) throw problem(messages.message("managerClosed"));
			const entry = this.entries.get(machine);
			if (!entry) { this.setState(machine, "stopped"); return; }
			this.cancelMonitor(entry);
			this.setState(machine, "stopping");
			try { await entry.vm.close(); }
			catch (error) { this.setState(machine, "stop_failed"); throw error; }
			if (this.entries.get(machine) === entry) this.entries.delete(machine);
			this.setState(machine, "stopped");
		});
	}

	/** Retain failed entries and allow shutdown cleanup to be retried. */
	close(): Promise<void> {
		if (this.closed) return this.closed;
		this.closing = true;
		for (const entry of this.entries.values()) this.cancelMonitor(entry);
		const closing = (async () => {
			await Promise.allSettled([...this.pending.values()]);
			const failures: unknown[] = [];
			await Promise.all([...this.entries].map(async ([machine, entry]) => {
				this.cancelMonitor(entry);
				try {
					await entry.vm.close();
					if (this.entries.get(machine) === entry) this.entries.delete(machine);
					this.setState(machine, "stopped");
				} catch (error) { this.setState(machine, "stop_failed"); failures.push(error); }
			}));
			if (failures.length) throw new AggregateError(failures, "VM shutdown cleanup failed");
		})();
		this.closed = closing;
		closing.catch(() => { if (this.closed === closing) this.closed = undefined; });
		return closing;
	}

	private async serial<T>(machine: GondolinMachineId, action: () => Promise<T>): Promise<T> {
		const previous = this.pending.get(machine);
		const next = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(action);
		this.pending.set(machine, next);
		try { return await next; }
		finally { if (this.pending.get(machine) === next) this.pending.delete(machine); }
	}
}
