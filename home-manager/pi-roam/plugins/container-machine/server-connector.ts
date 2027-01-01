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

// Never trust a prior discovery test: make/configure can be called directly and
// the target can change. Keep the v1 storage shape readable for existing rows.
export async function placeConfig(target: LocalConfig, context: Context): Promise<LocalConfig & { cwd: FolderPath }> {
	const probe = await connectMachine(target, "test", context);
	try {
		return { ...target, cwd: probe.host.home };
	} finally {
		probe.close();
	}
}

async function connectMachine(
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
		if (!placed.ok) throw containerError(messages.message("invalidFolder", target.cwd));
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
