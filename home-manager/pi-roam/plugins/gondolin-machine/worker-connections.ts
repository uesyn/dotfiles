// One worker-side connection per machine and workspace; no local-host fallback.
import { type Context, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	type ConnectionFetch,
	connectionFetch,
	type ExecutionEnv,
	openProcess,
	RemoteExecutionEnv,
	type RemoteInfo,
} from "@earendil-works/pi-roam/v1/worker";
import type { MachineProcess, MachineProcessOptions } from "@earendil-works/pi-roam/v1/worker/environments";
import type { HarnessLocation } from "@earendil-works/pi-roam/v1/worker/harness";
import type { GondolinMachineId } from "./contract.ts";
import { gondolinTransport } from "./src/transport.js";
import type { GondolinTarget } from "./target-contract.ts";

/** Stable namespace shared with the server's RemoteExecutionEnv. */
export function filesOf(machine: GondolinMachineId): string {
	return `uesyn.gondolin-machine:${machine}`;
}
export type TargetLookup = (
	machine: GondolinMachineId,
	workspace: WorkspaceId,
	context: Context,
) => Promise<GondolinTarget>;
type Kept = { target: GondolinTarget; connection: Connection; http: ConnectionFetch; context: Context };
export class WorkerConnections {
	readonly #lookup: TargetLookup;
	readonly #kept = new Map<string, Kept>();
	#closed = false;
	constructor(lookup: TargetLookup) {
		this.#lookup = lookup;
	}

	async env(
		machine: GondolinMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		context: Context,
	): Promise<ExecutionEnv> {
		const { connection } = await this.#connected(machine, workspace, context);
		return new RemoteExecutionEnv({ connection, id: filesOf(machine), cwd: location.folder });
	}
	async process(
		machine: GondolinMachineId,
		workspace: WorkspaceId,
		location: HarnessLocation,
		options: MachineProcessOptions,
		context: Context,
	): Promise<MachineProcess> {
		const { connection } = await this.#connected(machine, workspace, context);
		return openProcess(connection, { ...options, cwd: location.folder });
	}
	async fetch(
		machine: GondolinMachineId,
		workspace: WorkspaceId,
		input: string | URL | Request,
		init: RequestInit | undefined,
		context: Context,
	): Promise<Response> {
		const { http } = await this.#connected(machine, workspace, context);
		return http.fetch(input, init);
	}
	async info(machine: GondolinMachineId, workspace: WorkspaceId, context: Context): Promise<RemoteInfo> {
		const { connection } = await this.#connected(machine, workspace, context);
		return connection.info(context.abortSignal);
	}
	close(): void {
		this.#closed = true;
		for (const kept of this.#kept.values()) closeKept(kept);
		this.#kept.clear();
	}
	async #connected(machine: GondolinMachineId, workspace: WorkspaceId, context: Context): Promise<Kept> {
		const target = await this.#lookup(machine, workspace, context);
		if (this.#closed) throw new Error("gondolin: worker connections closed");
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
			transport: async (token, events, signal) => {
				// A Connection may reconnect long after the original request. Re-check
				// Work and target on *every* channel start, not only on env lookup.
				const current = await this.#lookup(machine, workspace, withAbortSignal(signal, next.context));
				if (this.#closed || signal.aborted || !sameTarget(current, target))
					throw new Error("gondolin: target changed or access withdrawn");
				return gondolinTransport(current.socketPath, current.daemonPath, token, events, signal);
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
function sameTarget(a: GondolinTarget, b: GondolinTarget): boolean {
	return a.socketPath === b.socketPath && a.daemonPath === b.daemonPath;
}
