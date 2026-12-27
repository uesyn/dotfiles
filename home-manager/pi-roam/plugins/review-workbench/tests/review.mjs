import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const reviewRoot = resolve(import.meta.dirname, "..");

// Simulate removing plugins without modifying the real package. Create writable
// directories even for read-only store sources; facet imports cannot follow
// symlinks out of the package to find PDF.js.
export async function subset(t, plugins) {
	const dir = await mkdtemp(join(tmpdir(), "review-subset-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const pkg = JSON.parse(await readFile(join(reviewRoot, "package.json"), "utf8"));
	pkg.chord.plugins = plugins;
	await writeFile(join(dir, "package.json"), JSON.stringify(pkg));
	for (const name of [...plugins, "review-sdk", "review-sdk/generated"]) {
		await mkdir(join(dir, name));
		for (const entry of await readdir(join(reviewRoot, name), { withFileTypes: true })) {
			if (entry.isFile()) await copyFile(join(reviewRoot, name, entry.name), join(dir, name, entry.name));
		}
	}
	const pdf = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
	const dep = join(dir, "node_modules/pdfjs-dist");
	await mkdir(join(dep, "wasm"), { recursive: true });
	for (const file of ["package.json", "wasm/jbig2_nowasm_fallback.js", "wasm/openjpeg_nowasm_fallback.js"])
		await copyFile(join(pdf, file), join(dep, file));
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
