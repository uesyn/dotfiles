import assert from "node:assert/strict";
import { it } from "node:test";
import type { GondolinMachineId } from "../contract.ts";
import { MachineSerial } from "../server.ts";

it("serializes startup against configuration and refuses changes after startup", async () => {
	const serial = new MachineSerial();
	const id = "one" as GondolinMachineId;
	let config = "old";
	let running = false;
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const starting = serial.run(id, async () => {
		serial.assertPresent(id);
		entered.resolve();
		await resume.promise;
		running = true;
	});
	await entered.promise;
	const change = serial.run(id, async () => {
		if (running) throw new Error("Stop the VM before changing its settings");
		config = "new";
	});
	resume.resolve();
	await starting;
	await assert.rejects(change, /Stop the VM/);
	assert.equal(config, "old");
	await serial.run(id, async () => {
		running = false;
	});
	await serial.run(id, async () => {
		if (running) throw new Error("running");
		config = "new";
	});
	assert.equal(config, "new");
});

it("refuses queued starts after deletion and does not block other machines", async () => {
	const serial = new MachineSerial();
	const id = "one" as GondolinMachineId;
	const other = "two" as GondolinMachineId;
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const deleting = serial.run(id, async () => {
		serial.markDeleted(id);
		entered.resolve();
		await resume.promise;
	});
	await entered.promise;
	const late = serial.run(id, async () => {
		serial.assertPresent(id);
		return "started";
	});
	assert.equal(await serial.run(other, async () => "independent"), "independent");
	resume.resolve();
	await deleting;
	await assert.rejects(late, /deleted/);
	// Admission now owns rejection. The per-queue tombstone should have retired.
	assert.doesNotThrow(() => serial.assertPresent(id));
});
