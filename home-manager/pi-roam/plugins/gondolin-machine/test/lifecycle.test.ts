import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_CONFIG, type GondolinMachineId } from "../contract.ts";
import { GondolinManager } from "../manager.ts";
// @ts-expect-error -- JavaScript substrate has no declarations
import { LocalVm } from "../src/local-vm.js";

const machine = "lifecycle-test" as GondolinMachineId;
const session = { alive: true, socketPath: "/tmp/lifecycle-test.sock" };
const eventually = async (condition: () => boolean) => {
	for (let i = 0; i < 100; i++) {
		if (condition()) return;
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error("timed out waiting for lifecycle state");
};

it("keeps failed close retryable and shares concurrent close calls", async () => {
	let closes = 0;
	let release!: () => void;
	const barrier = new Promise<void>(resolve => { release = resolve; });
	const guest = { id: "vm", exec: async () => ({ exitCode: 0 }), close: async () => { closes++; if (closes === 1) { await barrier; throw new Error("close failed"); } } };
	const vm = new LocalVm({ piEnvPath: "/dev/null" }, { createVm: async () => guest });
	await vm.start();
	const a = vm.close(), b = vm.close();
	assert.equal(a, b);
	release();
	await assert.rejects(a, /close failed/);
	await assert.rejects(() => vm.start(), /closed/);
	await vm.close();
	await vm.close();
	assert.equal(closes, 2);
});

it("retries startup cleanup if guest initialization and initial cleanup fail", async () => {
	let closes = 0;
	const guest = { exec: async () => ({ exitCode: 1, stderr: "install failed" }), close: async () => { if (++closes === 1) throw new Error("close failed"); } };
	const vm = new LocalVm({ piEnvPath: "/dev/null" }, { createVm: async () => guest });
	await assert.rejects(() => vm.start(), /startup and cleanup failed/);
	await vm.close();
	assert.equal(closes, 2);
});

it("retains failed stop and allows retry without starting a replacement", async () => {
	let closes = 0, starts = 0;
	const manager = new GondolinManager(undefined, { createVm: () => ({ start: async () => { starts++; return { id: "vm" }; }, close: async () => { if (++closes === 1) throw new Error("close failed"); } }), findSession: async () => session });
	await manager.target(machine, DEFAULT_CONFIG);
	await assert.rejects(() => manager.stop(machine), /close failed/);
	assert.equal(manager.state(machine), "stop_failed");
	await assert.rejects(() => manager.target(machine, DEFAULT_CONFIG), /Stop the VM/);
	await manager.stop(machine);
	assert.equal(manager.state(machine), "stopped");
	assert.equal(starts, 1);
	assert.equal(closes, 2);
	await manager.close();
});

it("marks unavailable IPC unknown, recovers without closing VM, and verifies cached targets", async () => {
	let live = true, closes = 0;
	const manager = new GondolinManager(undefined, { monitorIntervalMs: 5, createVm: () => ({ start: async () => ({ id: "vm" }), close: async () => { closes++; } }), findSession: async () => live ? session : null });
	try {
		await manager.target(machine, DEFAULT_CONFIG);
		live = false;
		await eventually(() => manager.state(machine) === "unknown");
		assert.equal(closes, 0);
		await assert.rejects(() => manager.target(machine, DEFAULT_CONFIG), /Stop the VM/);
		live = true;
		await eventually(() => manager.state(machine) === "running");
		live = false;
		await assert.rejects(() => manager.target(machine, DEFAULT_CONFIG), /status is unknown/);
		assert.equal(manager.state(machine), "unknown");
		await manager.stop(machine);
		assert.equal(manager.state(machine), "stopped");
	} finally { await manager.close(); }
});

it("retries failed manager shutdown without losing VM ownership", async () => {
	let closes = 0;
	const manager = new GondolinManager(undefined, { createVm: () => ({ start: async () => ({ id: "vm" }), close: async () => { if (++closes === 1) throw new Error("close failed"); } }), findSession: async () => session });
	await manager.target(machine, DEFAULT_CONFIG);
	await assert.rejects(() => manager.close(), /shutdown cleanup failed/);
	assert.equal(manager.state(machine), "stop_failed");
	await assert.rejects(() => manager.target(machine, DEFAULT_CONFIG), /closed/);
	await manager.close();
	assert.equal(closes, 2);
	assert.equal(manager.state(machine), "stopped");
});

it("bounds hung session checks so stop is not held indefinitely", async () => {
	let checks = 0, closes = 0;
	const manager = new GondolinManager(undefined, {
		monitorIntervalMs: 5, sessionTimeoutMs: 25,
		createVm: () => ({ start: async () => ({ id: "vm" }), close: async () => { closes++; } }),
		findSession: async () => ++checks === 1 ? session : new Promise<never>(() => {}),
	});
	await manager.target(machine, DEFAULT_CONFIG);
	await eventually(() => checks > 1);
	await manager.stop(machine);
	assert.equal(closes, 1);
	assert.equal(manager.state(machine), "stopped");
	await manager.close();
});

it("ignores a late health response after the old VM has been stopped", async () => {
	let calls = 0;
	let complete!: (value: typeof session) => void;
	const late = new Promise<typeof session>(resolve => { complete = resolve; });
	const manager = new GondolinManager(undefined, {
		monitorIntervalMs: 5, sessionTimeoutMs: 20,
		createVm: () => ({ start: async () => ({ id: "vm" }), close: async () => {} }),
		findSession: async () => ++calls === 1 ? session : late,
	});
	await manager.target(machine, DEFAULT_CONFIG);
	await eventually(() => calls > 1);
	await manager.stop(machine);
	complete(session);
	await new Promise(resolve => setTimeout(resolve, 20));
	assert.equal(manager.state(machine), "stopped");
	await manager.close();
});
