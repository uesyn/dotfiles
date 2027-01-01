// Test-only machines on an isolated Pi. Never attach to existing guests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { reviewRoot } from "../review.mjs";

function docker(...args) {
	return execFileSync("docker", args, { encoding: "utf8", timeout: 30000 }).trim();
}

export async function remote(t, mode = "docker") {
	const plugins = await mkdtemp(join(tmpdir(), "review-test-"));
	const source = join(plugins, "container-machine");
	const base = "/tmp"; // Inside the disposable Linux container, not the server.
	const user = "1000:1000";
	let server, id, machine, host, stopGuest;
	t.after(async () => {
		try {
			try {
				await stopGuest?.();
			} finally {
				await server?.close(ctx);
			}
		} finally {
			try {
				if (id) docker("rm", "-fv", id);
			} finally {
				await rm(plugins, { recursive: true, force: true });
			}
		}
	});
	let target;
	if (mode === "local") {
		target = { plugins: [], cwd: plugins, kind: ThisDevice.name };
	} else if (mode === "gondolin") {
		target = await (await import("./gondolin.mjs")).gondolin(plugins, docker);
	} else if (mode === "ssh") {
		target = await (await import("./ssh.mjs")).ssh(plugins, docker, t);
		id = target.id;
	} else {
		await cp(join(reviewRoot, "../container-machine"), source, {
			recursive: true,
			filter: (path) => !["node_modules", "test", ".git"].includes(basename(path)),
		});
		id = docker(
			"run",
			"--pull=never",
			"-d",
			"--network=none",
			"--cap-drop=ALL",
			"--user",
			user,
			"--workdir",
			base,
			"--entrypoint",
			"sleep",
			process.env.TEST_REVIEW_IMAGE,
			"600",
		);
		const cwd = docker("exec", "--user", user, id, "mktemp", "-d", `${base}/review-test-XXXXXXXX`);
		const created = docker("inspect", "--format", "{{.Created}}", id);
		target = {
			plugins: [source],
			cwd,
			kind: "uesyn.container-machine.existing",
			input: { runtime: "docker", id, created, user, cwd },
		};
	}
	const { cwd, kind, input } = target;
	server = await testServer({ plugins: target.plugins }, ctx);
	const things = await thingsStore(server.host, ctx);
	const principal = await owner(server, ctx);
	machine =
		mode === "local"
			? await server.host.root(async (c) => (await c.get(OneThing, { kind })).thing.value, ctx)
			: await things.make(
					{
						kind,
						name: "Review test",
						workspace: things.pi,
						input,
						by: { kind: "person", person: principal.person },
					},
					ctx,
				);
	async function connect() {
		if (target.lifecycle) {
			await target.lifecycle(server, things.pi, machine, principal, "start");
			stopGuest = async () => {
				await target.lifecycle(server, things.pi, machine, principal, "stop");
				stopGuest = undefined;
			};
		}
		host = await (await server.host.registry(MachineConnections, ctx)).value.reach(machine, kind, ctx);
		assert.ok(host);
		await target.prepare?.(host);
	}
	await connect();
	const helper = await readFile(join(import.meta.dirname, "helper.mjs"), "utf8");
	const uploaded = await host.env.writeFile(`${cwd}/helper.mjs`, helper, ctx);
	assert.ok(uploaded.ok, uploaded.error?.message);
	async function seed() {
		let out = "",
			err = "";
		const response = await host.env.exec(
			["node", "helper.mjs"],
			{
				cwd,
				timeout: 60,
				onOutput(chunk, _, info) {
					if (info.stream === "stderr") err += chunk;
					else out += chunk;
				},
			},
			ctx,
		);
		if (!response.ok) throw new Error(response.error.message);
		if (response.value.exitCode !== 0) throw new Error(err || "Remote command failed");
		return JSON.parse(out);
	}
	return {
		seed,
		// Keep every local test under the disposable root.
		testHost: () => ({ ...host, home: cwd }),
	};
}
