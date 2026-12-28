// One worker-side connection per machine and workspace; no local-host fallback.
import { type Context, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	type ConnectionFetch,
	connectionFetch,
	type ExecutionEnv,
	openProcess,
	piEnvDaemons,
	RemoteExecutionEnv,
	type RemoteInfo,
} from "@earendil-works/pi-roam/v1/worker";
import type { MachineProcess, MachineProcessOptions } from "@earendil-works/pi-roam/v1/worker/environments";
import type { HarnessLocation } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ContainerMachineId } from "./contract.ts";
import { command } from "./runtime.ts";
import type { ContainerTarget } from "./target-contract.ts";

/** Stable namespace shared with the server's RemoteExecutionEnv. */
export function filesOf(machine: ContainerMachineId): string {
	return `uesyn.container-machine:${machine}`;
}
export type TargetLookup = (
	machine: ContainerMachineId,
	workspace: WorkspaceId,
	context: Context,
) => Promise<ContainerTarget>;
type Kept = { target: ContainerTarget; connection: Connection; http: ConnectionFetch; context: Context };
export class WorkerConnections {
	readonly #lookup: TargetLookup;
	readonly #kept = new Map<string, Kept>();
	#closed = false;
	constructor(lookup: TargetLookup) {
		this.#lookup = lookup;
	}

	async env(
		machine: ContainerMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		context: Context,
	): Promise<ExecutionEnv> {
		const { connection } = await this.#connected(machine, workspace, context);
		return new RemoteExecutionEnv({ connection, id: filesOf(machine), cwd: location.folder });
	}
	async process(
		machine: ContainerMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		options: MachineProcessOptions,
		context: Context,
	): Promise<MachineProcess> {
		const { connection } = await this.#connected(machine, workspace, context);
		return openProcess(connection, { ...options, cwd: location.folder });
	}
	async fetch(
		machine: ContainerMachineId,
		workspace: WorkspaceId,
		input: string | URL | Request,
		init: RequestInit | undefined,
		context: Context,
	): Promise<Response> {
		const { http } = await this.#connected(machine, workspace, context);
		return http.fetch(input, init);
	}
	async info(machine: ContainerMachineId, workspace: WorkspaceId, context: Context): Promise<RemoteInfo> {
		const { connection } = await this.#connected(machine, workspace, context);
		return connection.info(context.abortSignal);
	}
	close(): void {
		this.#closed = true;
		for (const kept of this.#kept.values()) closeKept(kept);
		this.#kept.clear();
	}
	async #connected(machine: ContainerMachineId, workspace: WorkspaceId, context: Context): Promise<Kept> {
		const target = await this.#lookup(machine, workspace, context);
		if (this.#closed) throw new Error("container: worker connections closed");
		// Workspace is part of the key because access is admitted there.
		const key = JSON.stringify([machine, workspace]);
		const kept = this.#kept.get(key);
		if (kept && sameTarget(kept.target, target)) {
			kept.context = context;
			return kept;
		}
		if (kept) closeKept(kept);
		let next: Kept;
		const connection = new Connection({
			command: async (signal) => {
				// A Connection may reconnect long after the original request. Re-check
				// Work and target on *every* channel start, not only on env lookup.
				const current = await this.#lookup(machine, workspace, withAbortSignal(signal, next.context));
				if (this.#closed || signal.aborted || !sameTarget(current, target))
					throw new Error("container: target changed or access withdrawn");
				return command(current, piEnvDaemons(), signal);
			},
		});
		next = { target, connection, http: connectionFetch(connection), context };
		this.#kept.set(key, next);
		return next;
	}
}
function closeKept({ connection, http }: Kept): void {
	http.close();
	connection.close();
}
function sameTarget(a: ContainerTarget, b: ContainerTarget): boolean {
	return a.runtime === b.runtime && a.id === b.id && a.created === b.created && a.user === b.user && a.cwd === b.cwd;
}
