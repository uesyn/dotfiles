import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { ContainerMachine, type ContainerMachineId, Discovery, type LocalConfig } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("reserves container management for Pi owners, even for workspace admins", async (t) => {
	const copy = await mkdtemp(join(tmpdir(), "container-access-"));
	const path = process.env.PATH;
	t.after(async () => {
		process.env.PATH = path;
		await rm(copy, { recursive: true, force: true });
	});
	await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
	// Only the owner's inspect needs an engine. Keep this test off the real runtime.
	await writeFile(
		join(copy, "docker"),
		`#!/bin/sh
[ "$*" = "container inspect dev" ] || exit 1
echo '[{"Id":"dev","Created":"now","Name":"dev","Config":{},"State":{"Running":true,"Status":"running"}}]'
`,
		{ mode: 0o755 },
	);
	process.env.PATH = `${copy}:${path}`;
	const server = await testServer({ plugins: [copy] }, context);
	t.after(() => server.close(context));
	const things = await thingsStore(server.host, context);
	const workspace = things.pi;
	const principal = await person(server, { name: "Admin", role: "admin", in: [workspace] }, context);
	const piOwner = await owner(server, context);
	const input: LocalConfig = { runtime: "docker", id: "dev", created: "now", user: "1000", cwd: "/" };
	const make = (by: typeof principal) =>
		things.make(
			{ kind: ContainerMachine.name, name: "Dev", workspace, input, by: { kind: "person", person: by.person } },
			context,
		);
	await assert.rejects(make(principal), /Pi owner/);
	await assert.rejects(
		server.host.root(
			async (ctx) => {
				await ctx.get(Discovery, {});
			},
			context,
			{ principal },
		),
	);
	const thing = (await make(piOwner)) as ContainerMachineId;
	const configure = (config: LocalConfig, as = principal) =>
		server.host.root(
			async (ctx) => {
				const ref = await ctx.get(ContainerMachine.contract, { workspace, thing });
				await ref.configure!(config, ctx);
			},
			context,
			{ principal: as },
		);
	await server.host.root(async (ctx) => {
		const ref = await ctx.get(ContainerMachine.contract, { workspace, thing });
		assert.equal(ref.config!.value, null);
	}, context, { principal });
	await assert.rejects(configure({ ...input, cwd: "/work" }), /Pi owner/);
	await assert.rejects(configure({ ...input, user: "2000" }), /Pi owner/);
	await configure({ ...input, cwd: "/work" }, piOwner);
});
