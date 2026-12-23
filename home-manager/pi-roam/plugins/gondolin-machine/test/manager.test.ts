import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DEFAULT_CONFIG, type GondolinMachineId } from "../contract.ts";
import { GondolinManager } from "../manager.ts";
import { gondolinConnector, gondolinFilesOf } from "../server-connector.ts";

it(
	"shares one VM per machine, serves a Pi Roam execution environment, and restarts on stop",
	{ timeout: 90000 },
	async () => {
		const transitions: string[] = [];
		const manager = new GondolinManager((_id, state) => transitions.push(state));
		const id = "test-machine" as GondolinMachineId;
		try {
			const [a, b] = await Promise.all([manager.target(id, DEFAULT_CONFIG), manager.target(id, DEFAULT_CONFIG)]);
			assert.deepEqual(a, b);
			assert.equal(manager.state(id), "running");
			assert.deepEqual(transitions, ["starting", "running"]);
			await assert.rejects(() => manager.target(id, { ...DEFAULT_CONFIG, cpus: 1 }), /Stop the VM/);
			assert.equal(manager.state(id), "running");
			const connector = gondolinConnector(manager, async () => DEFAULT_CONFIG);
			const connection = await connector.connect(id, context);
			try {
				assert.equal(connection.host.env.id, gondolinFilesOf(id));
				const write = await connection.host.env.writeFile("/tmp/connector-test", "from server connector", context);
				assert.equal(write.ok, true);
				const read = await connection.host.env.readTextFile("/tmp/connector-test", context);
				assert.deepEqual(read, { ok: true, value: "from server connector" });
			} finally {
				connection.close();
			}
			// Releasing one connection must not stop the VM.
			assert.deepEqual(await manager.target(id, DEFAULT_CONFIG), a);
			await manager.stop(id);
			assert.equal(manager.state(id), "stopped");
			assert.deepEqual(transitions, ["starting", "running", "stopping", "stopped"]);
			const next = await manager.target(id, DEFAULT_CONFIG);
			assert.notEqual(next.socketPath, a.socketPath);
		} finally {
			await manager.close();
		}
		await assert.rejects(manager.target(id, DEFAULT_CONFIG), /closed/);
	},
);
