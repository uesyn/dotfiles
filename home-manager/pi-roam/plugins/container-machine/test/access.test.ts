import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { piEnvDaemons } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { ContainerMachine, type ContainerMachineId, Discovery, type LocalConfig } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("reserves container management for Pi owners, even for workspace admins", async (t) => {
	const copy = await mkdtemp(join(tmpdir(), "container-access-"));
	const path = process.env.PATH;
	const daemon = process.platform === "linux" ? piEnvDaemons().local : undefined;
	const bin = await mkdtemp(join(tmpdir(), "container-cli-"));
	t.after(async () => {
		process.env.PATH = path;
		await rm(bin, { recursive: true, force: true });
		await rm(copy, { recursive: true, force: true });
	});
	await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
	// No real engine: only launch the installed daemon, never the supplied shell command.
	if (daemon) await symlink(daemon, join(bin, "test-pi-env"));
	await writeFile(
		join(bin, "docker"),
		`#!/bin/sh
set -eu
if [ "$*" = "container inspect dev" ]; then
  echo '[{"Id":"dev","Created":"now","Name":"dev","Config":{},"State":{"Running":true,"Status":"running"}}]'
  exit 0
fi
[ "$1" = exec ] || exit 1
shift 7 # exec -i --user UID --workdir DIR dev
if [ "$1" = uname ]; then exec uname -m; fi
shift 5 # sh -c script pi-roam digest
case "$1" in
  check) echo present ;;
  launch) shift; exec "$(dirname "$0")/test-pi-env" "$@" ;;
  *) exit 1 ;;
esac
`,
		{ mode: 0o755 },
	);
	process.env.PATH = `${bin}:${path}`;
	const server = await testServer({ plugins: [copy] }, context);
	t.after(() => server.close(context));
	const things = await thingsStore(server.host, context);
	const workspace = things.pi;
	const principal = await person(server, { name: "Admin", role: "admin", in: [workspace] }, context);
	const piOwner = await owner(server, context);
	const input: LocalConfig = { runtime: "docker", id: "dev", created: "now", user: "1000", cwd: `${bin}/./` };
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
	if (!daemon) {
		t.diagnostic("Owner save checks need a local Linux pi-env");
		return;
	}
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
	const saved = () => server.host.root(async (ctx) => {
		const ref = await ctx.get(ContainerMachine.contract, { workspace, thing });
		return ref.config!.value?.cwd;
	}, context, { principal: piOwner });
	assert.equal(await saved(), await realpath(bin));
	await assert.rejects(configure({ ...input, cwd: join(bin, "missing") }, piOwner));
	assert.equal(await saved(), await realpath(bin));
	await configure({ ...input, cwd: `${copy}/./` }, piOwner);
	assert.equal(await saved(), await realpath(copy));
});
