import type { Context, FolderPath } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	connectionFetch,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnection,
	type MachineConnector,
} from "@earendil-works/pi-roam/v1/server/environments";
import { GondolinMachine, type GondolinMachineId, type LocalConfig } from "./contract.ts";
import type { GondolinManager, GondolinTarget } from "./manager.ts";
import { messages, problem } from "./messages.ts";
import { gondolinTransport } from "./src/transport.js";

/** The server and all workers must use this identical filesystem namespace. */
export function gondolinFilesOf(machine: GondolinMachineId): string {
	return `uesyn.gondolin-machine:${machine}`;
}

/** Settings must be read from the server's authoritative store, never a worker. */
export function gondolinConnector(
	manager: GondolinManager,
	configFor: (machine: GondolinMachineId, context: Context) => Promise<LocalConfig>,
	targetFor?: (machine: GondolinMachineId, context: Context) => Promise<GondolinTarget>,
): MachineConnector {
	return {
		kind: GondolinMachine.name,
		connect: (machine, context) =>
			connectMachine(manager, configFor, targetFor, machine as GondolinMachineId, context),
	};
}

async function connectMachine(
	manager: GondolinManager,
	configFor: (machine: GondolinMachineId, context: Context) => Promise<LocalConfig>,
	targetFor: ((machine: GondolinMachineId, context: Context) => Promise<GondolinTarget>) | undefined,
	machine: GondolinMachineId,
	context: Context,
): Promise<MachineConnection> {
	const target = targetFor
		? await targetFor(machine, context)
		: await manager.target(machine, await configFor(machine, context));
	const connection = new Connection({
		transport: async (token, events, signal) =>
			gondolinTransport(target.socketPath, target.daemonPath, token, events, signal),
	});
	const env = new RemoteExecutionEnv({ connection, id: gondolinFilesOf(machine), cwd: "/" });
	let home: FolderPath;
	let uploads: string;
	try {
		const info = await connection.info(context.abortSignal);
		if (info.os !== "linux") throw problem(messages.message("notLinux", info.os));
		uploads = remoteUploadsDir(info);
		const placed = await placedFolder(env, info.home, context);
		if (!placed.ok) throw placed.error;
		home = placed.value;
	} catch (error) {
		connection.close();
		throw error;
	}
	const http = connectionFetch(connection);
	return {
		host: {
			env,
			hidden: [],
			platform: "posix",
			home,
			uploads,
			terminals: keptTerminals(connection),
			fetch: http.fetch,
		},
		close: () => {
			http.close();
			connection.close();
		},
	};
}
