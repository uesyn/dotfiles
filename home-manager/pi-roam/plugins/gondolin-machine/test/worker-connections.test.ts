import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { HarnessLocation } from "@earendil-works/pi-roam/v1/worker/harness";
import type { GondolinMachineId } from "../contract.ts";
import { filesOf, WorkerConnections } from "../worker-connections.ts";

const machine = "test-machine" as GondolinMachineId;
const workspace = "test-workspace" as WorkspaceId;
const location = { folder: "/tmp" } as HarnessLocation;

it("refuses a denied target and does not fall back to host execution", async () => {
	const c = new WorkerConnections(async () => {
		throw new Error("denied");
	});
	try {
		await assert.rejects(c.env(machine, workspace, location, BACKGROUND_CONTEXT), /denied/);
	} finally {
		c.close();
	}
});

it("rechecks admission at channel start after initial lookup", async () => {
	let calls = 0;
	const c = new WorkerConnections(async () => {
		if (++calls > 1) throw new Error("revoked");
		return { socketPath: "/never-opened", daemonPath: "/tmp/pi-env" };
	});
	try {
		const env = await c.env(machine, workspace, location, BACKGROUND_CONTEXT);
		assert.equal(env.id, filesOf(machine));
		const result = await env.readTextFile("/etc/passwd", BACKGROUND_CONTEXT);
		assert.equal(result.ok, false);
		assert.ok(calls >= 2);
	} finally {
		c.close();
	}
});

it("rejects a lookup completed after closing", async () => {
	let resolve!: (target: { socketPath: string; daemonPath: string }) => void;
	const c = new WorkerConnections(
		() =>
			new Promise((r) => {
				resolve = r;
			}),
	);
	const pending = c.env(machine, workspace, location, BACKGROUND_CONTEXT);
	c.close();
	resolve({ socketPath: "/never-opened", daemonPath: "/tmp/pi-env" });
	await assert.rejects(pending, /closed/);
});

it("uses pi-env inside the same Gondolin VM as the server connector", { timeout: 90000 }, async () => {
	const { GondolinManager } = await import("../manager.ts");
	const { gondolinConnector } = await import("../server-connector.ts");
	const { DEFAULT_CONFIG } = await import("../contract.ts");
	const manager = new GondolinManager();
	const connections = new WorkerConnections(async (id) => manager.target(id, DEFAULT_CONFIG));
	let server: Awaited<ReturnType<ReturnType<typeof gondolinConnector>["connect"]>> | undefined;
	try {
		server = await gondolinConnector(manager, async () => DEFAULT_CONFIG).connect(machine, BACKGROUND_CONTEXT);
		const write = await server.host.env.writeFile("/tmp/worker-shared", "inside-the-vm", BACKGROUND_CONTEXT);
		assert.equal(write.ok, true);
		const env = await connections.env(machine, workspace, location, BACKGROUND_CONTEXT);
		const read = await env.readTextFile("/tmp/worker-shared", BACKGROUND_CONTEXT);
		assert.deepEqual(read, { ok: true, value: "inside-the-vm" });
	} finally {
		connections.close();
		server?.close();
		await manager.close();
	}
});
