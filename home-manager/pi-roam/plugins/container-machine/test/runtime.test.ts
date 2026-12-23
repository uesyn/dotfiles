import assert from "node:assert/strict";
import { it } from "node:test";
import { details, execArgs, verify } from "../runtime.ts";

const base = {
	Id: "abc",
	Created: "2026-01-01",
	Name: "/dev",
	State: { Running: true, Status: "running" },
	Config: { Image: "node", Env: ["PRIVATE=1"] },
	Mounts: [{ Name: "cache", Destination: "/cache", RW: true }],
	NetworkSettings: { Networks: { dev: {} }, Ports: { "80/tcp": [{ HostIp: "127.0.0.1", HostPort: "8080" }] } },
};
it("projects Docker fields without returning environment or labels", () => {
	assert.deepEqual(details("docker", base), {
		id: "abc",
		created: base.Created,
		name: "dev",
		image: "node",
		cwd: "/",
		user: "",
		mounts: ["cache → /cache rw"],
		networks: ["dev"],
		ports: ["127.0.0.1:8080 → 80/tcp"],
	});
	for (const state of [{ Paused: true }, { Restarting: true }, { Running: false }])
		assert.equal(details("docker", { ...base, State: { ...base.State, ...state } }), undefined);
});
it("accepts Podman image name and bind mount", () => {
	const row = details("podman", {
		...base,
		Name: "dev",
		Config: { WorkingDir: "/code" },
		ImageName: "node",
		Mounts: [{ Source: "/src", Destination: "/code", RW: false }],
	});
	assert.equal(row?.cwd, "/code");
	assert.equal(row.image, "node");
	assert.deepEqual(row.mounts, ["/src → /code ro"]);
});
it("uses Apple configuration identity rather than startedDate", () => {
	const configuration = {
		id: "dev",
		creationDate: 123,
		image: { reference: "node" },
		initProcess: { workingDirectory: "/work" },
		mounts: [{ source: "/src", destination: "/work", options: ["ro"] }],
		networks: [{ network: "default" }],
		publishedPorts: [{ hostAddress: "127.0.0.1", hostPort: 8080, containerPort: 80, proto: "tcp" }],
	};
	const row = details("container", { configuration, status: "running", startedDate: 456 });
	assert.equal(row?.created, "123");
	assert.equal(row.cwd, "/work");
	assert.deepEqual(row.mounts, ["/src → /work ro"]);
	assert.deepEqual(row.networks, ["default"]);
	assert.deepEqual(row.ports, ["127.0.0.1:8080 → 80/tcp"]);
	assert.equal(details("container", { configuration, status: "stopped" }), undefined);
});
it("passes cwd and user as distinct arguments and refuses option-like IDs", async () => {
	const config = { runtime: "docker" as const, id: "abc", user: "1000:1000", cwd: "/work dir", created: "now" };
	assert.deepEqual(execArgs(config), ["exec", "-i", "--user", "1000:1000", "--workdir", "/work dir", "abc"]);
	await assert.rejects(verify({ ...config, id: "--help" }), /Invalid container ID/);
});
