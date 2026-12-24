import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PiEnvDaemons } from "@earendil-works/pi-roam/v1/server";
import { cacheScript } from "./cache.ts";
import type { Details, LocalConfig, Runtime } from "./contract.ts";

const validId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
async function run(runtime: Runtime, args: string[], signal?: AbortSignal, input?: Buffer): Promise<string> {
	if (!["docker", "podman", "container"].includes(runtime)) throw new Error("Unknown runtime");
	return new Promise((resolve, reject) => {
		const child = execFile(
			runtime,
			args,
			{ signal, timeout: 30000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
			(error, out, err) => {
				if (error)
					reject(new Error(`${runtime} ${args[0]}: ${err.trim().slice(-512) || error.code || "command failed"}`));
				else resolve(out.trim());
			},
		);
		child.stdin?.on("error", reject);
		child.stdin?.end(input);
	});
}
type Snapshot = {
	startedDate?: string | number;
	configuration?: {
		id: string;
		creationDate: string | number;
		image?: { reference: string };
		initProcess?: { workingDirectory?: string; user?: unknown };
		mounts?: { source?: string; type?: { volume?: { name: string } }; destination: string; options?: string[] }[];
		networks?: { network: string }[];
		publishedPorts?: { hostAddress: string; hostPort: number; containerPort: number; proto: string }[];
	};
	status?: string;
};
type EngineInfo = {
	Id?: string;
	ID?: string;
	Name: string;
	Created: string;
	ImageName?: string;
	State?: { Running: boolean; Paused?: boolean; Restarting?: boolean; Status: string };
	Config: { Image?: string; WorkingDir?: string; User?: string };
	Mounts?: { Name?: string; Source?: string; Type?: string; Destination: string; RW: boolean }[];
	NetworkSettings?: {
		Networks?: Record<string, unknown>;
		Ports?: Record<string, { HostIp: string; HostPort: string }[] | null>;
	};
};
// Project only display fields; inspect also includes environment values and labels.
export function details(runtime: Runtime, row: Snapshot | EngineInfo): Details | undefined {
	if (runtime === "container") {
		if (!("configuration" in row)) return;
		const c = row.configuration;
		if (row.status !== "running" || !c?.creationDate || typeof c.id !== "string" || !validId.test(c.id)) return;
		return {
			id: c.id,
			created: String(c.creationDate),
			name: c.id,
			image: c.image?.reference ?? "",
			cwd: c.initProcess?.workingDirectory || "/",
			user: typeof c.initProcess?.user === "string" ? c.initProcess.user : "",
			mounts: (c.mounts ?? []).map(
				(m) =>
					`${m.type?.volume?.name ?? m.source ?? "tmpfs"} → ${m.destination} ${(m.options ?? []).includes("ro") ? "ro" : "rw"}`,
			),
			networks: (c.networks ?? []).map((n) => n.network),
			ports: (c.publishedPorts ?? []).map((p) => `${p.hostAddress}:${p.hostPort} → ${p.containerPort}/${p.proto}`),
		};
	}
	if (!("Config" in row)) return;
	const id = row.Id ?? row.ID;
	if (
		!row.State?.Running ||
		row.State.Paused ||
		row.State.Restarting ||
		row.State.Status !== "running" ||
		!row.Created ||
		typeof id !== "string" ||
		!validId.test(id)
	)
		return;
	const network = row.NetworkSettings ?? {};
	return {
		id,
		created: String(row.Created),
		name: row.Name.replace(/^\//, ""),
		image: row.Config.Image ?? row.ImageName ?? "",
		cwd: row.Config.WorkingDir || "/",
		user: row.Config.User || "",
		mounts: (row.Mounts ?? []).map((m) => `${m.Name || m.Source || m.Type} → ${m.Destination} ${m.RW ? "rw" : "ro"}`),
		networks: Object.keys(network.Networks ?? {}),
		ports: Object.entries(network.Ports ?? {}).flatMap(([port, bindings]) =>
			Array.isArray(bindings) ? bindings.map((b) => `${b.HostIp}:${b.HostPort} → ${port}`) : [],
		),
	};
}
async function inspect(runtime: Runtime, ids: string[], signal?: AbortSignal) {
	if (!ids.length) return [];
	if (ids.some((id) => !validId.test(id))) throw new Error("Invalid container ID");
	const args = runtime === "container" ? ["inspect"] : ["container", "inspect"];
	const rows = JSON.parse(await run(runtime, [...args, ...ids], signal));
	return (rows as (Snapshot | EngineInfo)[]).map((r) => details(runtime, r)).filter((d) => d !== undefined);
}
export async function list(runtime: Runtime, signal?: AbortSignal) {
	const args = runtime === "container" ? ["list", "--quiet"] : ["ps", "--no-trunc", "--quiet"];
	const ids = (await run(runtime, args, signal)).split(/\s+/).filter(Boolean);
	return inspect(runtime, ids, signal);
}
export async function verify(c: LocalConfig, signal?: AbortSignal) {
	const [found] = await inspect(c.runtime, [c.id], signal);
	if (!found || found.id !== c.id || found.created !== c.created)
		throw new Error("Container stopped or replaced. Refresh and select a running container.");
}
export function execArgs(c: LocalConfig) {
	return ["exec", "-i", ...(c.user ? ["--user", c.user] : []), "--workdir", c.cwd, c.id];
}
export async function command(c: LocalConfig, daemons: PiEnvDaemons, signal: AbortSignal) {
	await verify(c, signal);
	const prefix = execArgs(c);
	const cpu = await run(c.runtime, [...prefix, "uname", "-m"], signal);
	const arch = cpu === "aarch64" || cpu === "arm64" ? "arm64" : cpu === "x86_64" ? "x64" : undefined;
	const binary = arch && daemons.for({ platform: "linux", arch });
	if (!binary) throw new Error(`No Linux pi-env for ${cpu}`);
	// Hash the exact bytes sent on a miss, even if the local installation changes.
	const bytes = await readFile(binary, { signal });
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	const cache = [...prefix, "sh", "-c", cacheScript, "pi-roam", sha256];
	const state = await run(c.runtime, [...cache, "check"], signal);
	if (state === "missing") await run(c.runtime, [...cache, "upload"], signal, bytes);
	else if (state !== "present") throw new Error("Unexpected pi-env cache response");
	// Connection appends serve and its arguments. Recheck in the launching process.
	return [c.runtime, ...cache, "launch"];
}
