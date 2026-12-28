import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import {
	builtInPlugin,
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { GondolinMachineId } from "../contract.ts";
import { DEFAULT_CONFIG, GondolinMachine } from "../contract.ts";
import { GondolinTargets } from "../target-contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("starts the plugin on a real test server and reaches a Gondolin machine", { timeout: 180_000 }, async () => {
	// testServer rejects overlapping roots when its installed built-ins live in
	// this repository's node_modules. Copy plugin sources and runtime dependencies.
	const copy = await mkdtemp(join(tmpdir(), "gondolin-e2e-"));
	await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
	await mkdir(join(copy, "node_modules", "@earendil-works"), { recursive: true });
	const scoped = join(ROOT, "node_modules", "@earendil-works");
	for (const name of await readdir(scoped)) {
		if (name === "gondolin" || name.startsWith("gondolin-"))
			await cp(join(scoped, name), join(copy, "node_modules", "@earendil-works", name), { recursive: true });
	}
	await cp(join(ROOT, "node_modules", "cbor2"), join(copy, "node_modules", "cbor2"), { recursive: true });
	await cp(join(ROOT, "node_modules", "@cto.af"), join(copy, "node_modules", "@cto.af"), { recursive: true });
	let server: Awaited<ReturnType<typeof testServer>> | undefined;
	try {
		server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
		const things = await thingsStore(server.host, context);
		const made = await things.make(
			{
				kind: GondolinMachine.name,
				name: "Gondolin integration test",
				workspace: things.pi,
				input: DEFAULT_CONFIG,
				by: { kind: "plugin", plugin: ids.plugin("uesyn.gondolin-machine") },
			},
			context,
		);
		// The created kind implements Machine.
		const machine = made as MachineId;
		const principal = await owner(server, context);
		const lifecycle = async (op: "start" | "stop") =>
			server!.host.root(
				async (ctx) => {
					const machineRef = await ctx.get(GondolinMachine.contract, { workspace: things.pi, thing: made });
					return machineRef[op]!(ctx);
				},
				context,
				{ principal },
			);
		const configure = async (value = DEFAULT_CONFIG) =>
			server!.host.root(
				async (ctx) => {
					const ref = await ctx.get(GondolinMachine.contract, { workspace: things.pi, thing: made });
					return ref.configure!(value, ctx);
				},
				context,
				{ principal },
			);
		const state = async () =>
			server!.host.root(
				async (ctx) => {
					const ref = await ctx.get(GondolinMachine.contract, { workspace: things.pi, thing: made });
					return ref.vmState!.value;
				},
				context,
				{ principal },
			);
		assert.equal(await state(), "stopped");
		await assert.rejects(
			() =>
				server!.host
					.registry(MachineConnections, context)
					.then((registry) => registry.value.reach(machine, GondolinMachine.name, context)),
			/stopped/i,
		);
		assert.equal(await state(), "stopped");
		await configure();
		await lifecycle("start");
		assert.equal(await state(), "running");
		await assert.rejects(() => configure(), /Stop the VM/);
		const host = await (await server.host.registry(MachineConnections, context)).value.reach(
			machine,
			GondolinMachine.name,
			context,
		);
		assert.ok(host, "the machine kind must have a connector");
		assert.equal(host.platform, "posix");
		const write = await host.env.writeFile("/tmp/pi-roam-e2e", "from testServer", context);
		assert.equal(write.ok, true);
		assert.deepEqual(await host.env.readTextFile("/tmp/pi-roam-e2e", context), {
			ok: true,
			value: "from testServer",
		});
		const h = await testHarness(
			server,
			{
				plugins: [copy, builtInPlugin("environments"), builtInPlugin("tools")],
				location: { machine, folder: host.home },
			},
			context,
		);
		try {
			await h.held(machine, (held) => held.granted.has("work"), context);
			const target = await h.host.root(
				async (ctx) =>
					(
						await ctx.get(GondolinTargets, { workspace: h.workspace, machine: machine as GondolinMachineId })
					).target(ctx),
				context,
			);
			assert.ok(target.socketPath);
			const unknown = ids.thing("no-such-machine") as GondolinMachineId;
			await assert.rejects(() =>
				h.host.root(
					async (ctx) =>
						(await ctx.get(GondolinTargets, { workspace: h.workspace, machine: unknown })).target(ctx),
					context,
				),
			);

			await server.host.root(
				async (ctx) => {
					const workspace = await ctx.get(Workspace, { workspace: h.workspace });
					await workspace.setRole!(
						{ party: { kind: "agent", session: h.session }, thing: machine, role: "none" },
						ctx,
					);
				},
				context,
				{ principal },
			);
			await assert.rejects(() =>
				h.host.root(
					async (ctx) =>
						(
							await ctx.get(GondolinTargets, { workspace: h.workspace, machine: machine as GondolinMachineId })
						).target(ctx),
					context,
				),
			);

			await server.host.root(
				async (ctx) => {
					const workspace = await ctx.get(Workspace, { workspace: h.workspace });
					await workspace.unsetRole!({ party: { kind: "agent", session: h.session }, thing: machine }, ctx);
				},
				context,
				{ principal },
			);
			await h.held(machine, (held) => held.granted.has("work"), context);
			h.respond([
				fauxAssistantMessage([fauxToolCall("read", { path: "/tmp/pi-roam-e2e" })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("done")]),
			]);
			assert.equal((await h.ask("Read the test file.", context)).status, "done");
			assert.equal(h.results().length, 1);
			assert.equal(h.results()[0]!.isError, false, h.results()[0]!.text);
			assert.match(h.results()[0]!.text, /from testServer/);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
		await lifecycle("stop");
		assert.equal(await state(), "stopped");
		await assert.rejects(
			() =>
				server!.host
					.registry(MachineConnections, context)
					.then((registry) => registry.value.reach(machine, GondolinMachine.name, context)),
			/stopped/i,
		);
		assert.equal(await state(), "stopped");
		await configure({ ...DEFAULT_CONFIG, cpus: 1 });
		assert.equal(await state(), "stopped");
		await lifecycle("start");
		assert.equal(await state(), "running");
		const restarted = await (await server.host.registry(MachineConnections, context)).value.reach(
			machine,
			GondolinMachine.name,
			context,
		);
		assert.ok(restarted);
		await lifecycle("stop");
		assert.deepEqual(server.errors, []);
	} finally {
		try {
			await server?.close(context);
		} finally {
			await rm(copy, { recursive: true, force: true });
		}
	}
});
