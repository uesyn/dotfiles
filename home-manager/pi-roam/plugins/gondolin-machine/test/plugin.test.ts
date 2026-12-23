import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { compile } from "@earendil-works/pi-schema";
import { DEFAULT_CONFIG, GondolinMachine, LocalConfig } from "../contract.ts";
import { gondolinPlugin } from "../plugin.ts";
import server from "../server.ts";

it("requires a network policy and defaults to deny with no rules", () => {
	const check = compile(LocalConfig).check;
	assert.deepEqual(DEFAULT_CONFIG.networkPolicy, { defaultAction: "deny", rules: [] });
	assert.equal(check({ memory: "1G", cpus: 2 }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, networkEnabled: false }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, allowedHosts: [] }), false);
});

it("validates network rules and bounded nested conditions", () => {
	const check = compile(LocalConfig).check;
	const leaf = { type: "condition", field: "host", operator: "subdomain", value: "example.com" };
	const group = (children: unknown[]) => ({ type: "group", operator: "and", children });
	const config = (condition: unknown, action = "allow") => ({
		...DEFAULT_CONFIG, networkPolicy: { defaultAction: "deny", rules: [{ action, condition }] },
	});
	assert.equal(check(config(group([leaf, group([leaf])]))), true);
	assert.equal(check(config(group([group([group([group([leaf])])])]))), true);
	assert.equal(check(config(group([group([group([group([group([leaf])])])])]))), false);
	assert.equal(check(config(group([leaf]), "block")), false);
	assert.equal(check(config(leaf)), false);
	assert.equal(check(config(group([{ ...leaf, field: "ip" }]))), false);
	assert.equal(check(config(group([{ ...leaf, operator: "regex" }]))), false);
	assert.equal(check(config(group([{ ...leaf, field: "method", operator: "suffix" }]))), false);
	assert.equal(check(config(group([{ ...leaf, field: "path", operator: "prefix", value: "/api" }]))), true);
	assert.equal(check(config(group([]))), false);
	assert.equal(check(config(group([{ ...leaf, value: "" }]))), false);
	assert.equal(check(config({ ...group([leaf]), operator: "xor" })), false);
	assert.equal(check(config(group(Array(33).fill(leaf)))), false);
	assert.equal(check({ ...DEFAULT_CONFIG, networkPolicy: { defaultAction: "deny", rules: Array(257).fill({ action: "allow", condition: group([leaf]) }) } }), false);
});

it("accepts supported local options and rejects malformed option types", () => {
	const check = compile(LocalConfig).check;
	assert.equal(check(DEFAULT_CONFIG), true);
	assert.equal(
		check({
			...DEFAULT_CONFIG,
			image: "alpine-base:latest",
			vmm: "qemu",
			mounts: [{ host: "/tmp/src", guest: "/workspace", readOnly: true }],
			env: { LANG: "C" },
			rootfs: { mode: "cow", size: "8G" },
			startTimeoutMs: 15000,
		}),
		true,
	);
	assert.equal(check({ ...DEFAULT_CONFIG, vmm: "remote" }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, rootfs: { mode: "bad" } }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, rootfs: { size: "0G" } }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, startTimeoutMs: 0 }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, mounts: [{ host: "/host", guest: "relative" }] }), false);
	assert.equal(check({ ...DEFAULT_CONFIG, native: { remote: true } }), false);
});

it("registers the Gondolin machine kind on a test host", async () => {
	const k = await kindServer(
		{ name: gondolinPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		GondolinMachine,
		context,
	);
	try {
		assert.ok(k);
	} finally {
		await k.close();
	}
});
