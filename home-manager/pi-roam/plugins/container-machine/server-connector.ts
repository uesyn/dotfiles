import type { Context, FolderPath } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	connectionFetch,
	piEnvDaemons,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnection,
	type MachineConnector,
} from "@earendil-works/pi-roam/v1/server/environments";
import { ContainerMachine, type ContainerMachineId, type LocalConfig } from "./contract.ts";
import { containerError, messages } from "./messages.ts";
import { command } from "./runtime.ts";
export function containerConnector(
	configFor: (machine: ContainerMachineId, ctx: Context) => Promise<LocalConfig>,
): MachineConnector {
	return {
		kind: ContainerMachine.name,
		connect: async (machine, ctx) =>
			connectMachine(await configFor(machine as ContainerMachineId, ctx), machine, ctx),
	};
}
export async function connectMachine(
	target: LocalConfig,
	machine: string,
	context: Context,
): Promise<MachineConnection> {
	const connection = new Connection({ command: (signal) => command(target, piEnvDaemons(), signal) });
	const env = new RemoteExecutionEnv({ connection, id: `uesyn.container-machine:${machine}`, cwd: target.cwd });
	let home: FolderPath;
	let uploads: string;
	try {
		const info = await connection.info(context.abortSignal);
		if (info.os !== "linux") throw containerError(messages.message("notLinux", info.os));
		uploads = remoteUploadsDir(info);
		const placed = await placedFolder(env, target.cwd, context);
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
