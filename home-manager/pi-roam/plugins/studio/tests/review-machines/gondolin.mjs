import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { cp, mkdir, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomBytes } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { reviewRoot } from "../review.mjs";

// Only these two throwaway directories are mounted. Alpine-base includes Node but not Git.
export async function gondolin(root, docker) {
	const src = join(reviewRoot, "../gondolin-machine");
	// The test client and server must see the same Chord contract registry.
	const hooks = registerHooks({
		resolve(specifier, context, next) {
			return specifier.startsWith("@earendil-works/pi-roam/")
				? next(specifier, { ...context, parentURL: import.meta.url })
				: next(specifier, context);
		},
	});
	const { DEFAULT_CONFIG, GondolinMachine } = await import(join(src, "contract.ts")).finally(() => hooks.deregister());
	const plugin = join(root, "plugin");
	await cp(src, plugin, { recursive: true, filter: (p) => !["node_modules", "test", ".git"].includes(basename(p)) });
	const modules = join(src, "node_modules"),
		scope = "@earendil-works";
	for (const name of await readdir(join(modules, scope))) {
		if (name === "gondolin" || name.startsWith("gondolin-"))
			await cp(join(modules, scope, name), join(plugin, "node_modules", scope, name), { recursive: true });
	}
	for (const name of ["cbor2", "@cto.af"])
		await cp(join(modules, name), join(plugin, "node_modules", name), { recursive: true });
	const tools = join(root, "tools"),
		volume = join(root, "volume");
	await mkdir(tools);
	await mkdir(volume);
	const image = docker(
		"create",
		"--pull=never",
		"--network=none",
		"--entrypoint",
		"sh",
		process.env.TEST_REVIEW_GIT_IMAGE,
	);
	try {
		for (const file of ["git", "../lib/libpcre2-8.so.0"])
			docker("cp", "-L", `${image}:${join("/usr/bin", file)}`, tools);
	} finally {
		docker("rm", "-v", image);
	}
	const cwd = `/tmp/review-test-${randomBytes(6).toString("hex")}`;
	const input = {
		...DEFAULT_CONFIG,
		vmm: "qemu",
		startTimeoutMs: 120000,
		mounts: [
			{ host: tools, guest: "/mnt/testtools", readOnly: true },
			{ host: volume, guest: cwd, readOnly: false },
		],
	};
	return {
		plugins: [plugin],
		cwd,
		kind: GondolinMachine.name,
		input,
		async lifecycle(server, workspace, machine, principal, op) {
			await server.host.root(
				async (c) => {
					const ref = await c.get(GondolinMachine.contract, { workspace, thing: machine });
					await ref[op](c);
				},
				ctx,
				{ principal },
			);
		},
		async prepare(host) {
			let log = "";
			const result = await host.env.exec(
				[
					"sh",
					"-ec",
					`
				if ! command -v git >/dev/null; then
					cp /mnt/testtools/git /usr/bin/git
					chmod 755 /usr/bin/git
					cp -n /mnt/testtools/libpcre2-8.so.0 /usr/lib/
				fi
				git --version; node --version`,
				],
				{
					cwd,
					timeout: 60,
					onOutput(chunk) {
						log += chunk;
					},
				},
				ctx,
			);
			assert.ok(result.ok && result.value.exitCode === 0, result.error?.message ?? log);
		},
	};
}
