import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { cacheScript } from "../cache.ts";

it(
	"checks a private per-digest cache, repairs corruption and refuses changed files at launch",
	{ skip: process.platform !== "linux" },
	async (t) => {
		const home = await mkdtemp(join(tmpdir(), "pi cache "));
		t.after(() => rm(home, { recursive: true, force: true }));
		const bytes = '#!/bin/sh\nprintf "%s" "$1"\n';
		const digest = createHash("sha256").update(bytes).digest("hex");
		const dir = join(home, ".cache/pi-roam/bin");
		const file = join(dir, `pi-env-${digest}`);
		const run = (action: string, input = "") =>
			execFileSync("sh", ["-c", cacheScript, "test", digest, action, "serve"], {
				env: { ...process.env, HOME: home },
				input,
				encoding: "utf8",
				stdio: "pipe",
			}).trim();
		assert.equal(run("check"), "missing");
		assert.throws(() => run("upload", "wrong"), /SHA-256/);
		assert.deepEqual(await readdir(dir), []);
		run("upload", bytes);
		assert.equal((await stat(file)).mode & 0o777, 0o700);
		assert.equal(run("check"), "present");
		assert.equal(run("launch"), "serve");
		await writeFile(file, "corrupt");
		assert.equal(run("check"), "missing");
		assert.throws(() => run("launch"), /cache changed/);
		run("upload", bytes);
		assert.equal(await readFile(file, "utf8"), bytes);
		await unlink(file);
		const other = join(home, "other");
		await writeFile(other, bytes, { mode: 0o700 });
		await symlink(other, file);
		assert.equal(run("check"), "missing");
		run("upload", bytes);
		assert.equal(run("launch"), "serve");
		assert.notEqual((await stat(file)).ino, (await stat(other)).ino);
	},
);
