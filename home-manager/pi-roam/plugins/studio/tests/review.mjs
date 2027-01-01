import { route } from "../plugins/viewers/route.ts";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const reviewRoot = resolve(import.meta.dirname, "..");

// Simulate removing plugins without modifying the real package. Create writable
// directories even for read-only store sources. Only stage runtime sources.
export async function subset(t, plugins) {
	const dir = await mkdtemp(join(tmpdir(), "review-subset-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const pkg = JSON.parse(await readFile(join(reviewRoot, "package.json"), "utf8"));
	pkg.chord.plugins = plugins.map((name) => `plugins/${name}`);
	await writeFile(join(dir, "package.json"), JSON.stringify(pkg));
	for (const name of [...pkg.chord.plugins, "review-sdk", "review-sdk/generated"]) {
		await mkdir(join(dir, name), { recursive: true });
		for (const entry of await readdir(join(reviewRoot, name), { withFileTypes: true })) {
			if (entry.isFile() && (entry.name === "plugin.json" || /\.(tsx?|css|md)$/.test(entry.name) || name === "review-sdk/generated"))
				await copyFile(join(reviewRoot, name, entry.name), join(dir, name, entry.name));
		}
	}
	return dir;
}

// Synthetic, repository-local identity: tests never read the operator's Git
// profile or depend on signing keys and global hooks.
export function fixtureGit(cwd) {
	const id = randomUUID();
	return (...args) =>
		execFileSync("git", ["-c", `user.name=${id}`, "-c", `user.email=${id}`, "-c", "commit.gpgsign=false", ...args], {
			cwd,
			encoding: "utf8",
			env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
		}).trim();
}

export function workingDiff(machine, root, path) {
	const range = { from: "working", to: "working" };
	const parts = route.format({ kind: "diff", machine, root, path, range });
	return `-/~side/uesyn.viewers.resource/${parts.map(encodeURIComponent).join("/")}`;
}
