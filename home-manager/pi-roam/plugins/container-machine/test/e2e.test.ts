import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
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
import type { ContainerMachineId } from "../contract.ts";
import { ContainerMachine, Discovery } from "../contract.ts";
import { verify } from "../runtime.ts";
import { ContainerTargets } from "../target-contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it(
	"starts the plugin on a real test server and reaches a Container machine",
	{ timeout: 90000, skip: !process.env.TEST_CONTAINER },
	async () => {
		// testServer rejects overlapping roots when its installed built-ins live in
		// this repository's node_modules. Copy plugin sources and runtime dependencies.
		const copy = await mkdtemp(join(tmpdir(), "container-e2e-"));
		await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
		let server: Awaited<ReturnType<typeof testServer>> | undefined;
		try {
			server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
			const things = await thingsStore(server.host, context);
			const principal = await owner(server, context);
			const input = await server.host.root(
				async (ctx) => {
					const discovery = await ctx.get(Discovery, {});
					const found = (await discovery.list("docker", ctx)).find((c) => c.id === process.env.TEST_CONTAINER);
					assert.ok(found);
					const config = {
						runtime: "docker" as const,
						id: found.id,
						created: found.created,
						user: "1000:1000",
						cwd: "/tmp",
					};
					await discovery.test(config, ctx);
					return config;
				},
				context,
				{ principal },
			);
			await assert.rejects(verify({ ...input, created: "other" }), /replaced/);
			const made = await things.make(
				{
					kind: ContainerMachine.name,
					name: "Container integration test",
					workspace: things.pi,
					input,
					by: { kind: "person", person: principal.person },
				},
				context,
			);
			// The created kind implements Machine.
			const machine = made as MachineId;
			const host = await (await server.host.registry(MachineConnections, context)).value.reach(
				machine,
				ContainerMachine.name,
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
							await ctx.get(ContainerTargets, { workspace: h.workspace, machine: machine as ContainerMachineId })
						).target(ctx),
					context,
				);
				assert.equal(target.id, input.id);
				const unknown = ids.thing("no-such-machine") as ContainerMachineId;
				await assert.rejects(() =>
					h.host.root(
						async (ctx) =>
							(await ctx.get(ContainerTargets, { workspace: h.workspace, machine: unknown })).target(ctx),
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
								await ctx.get(ContainerTargets, {
									workspace: h.workspace,
									machine: machine as ContainerMachineId,
								})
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
					fauxAssistantMessage([fauxToolCall("bash", { command: "pwd; id -u" })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("done")]),
				]);
				assert.equal((await h.ask("Read the test file.", context)).status, "done");
				assert.equal(h.results().length, 2);
				assert.match(h.results()[1]!.text, /\/tmp\s+1000/);
				assert.equal(h.results()[0]!.isError, false, h.results()[0]!.text);
				assert.match(h.results()[0]!.text, /from testServer/);
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(context);
			}
			assert.deepEqual(server.errors, []);
		} finally {
			try {
				await server?.close(context);
			} finally {
				await rm(copy, { recursive: true, force: true });
			}
		}
	},
);
