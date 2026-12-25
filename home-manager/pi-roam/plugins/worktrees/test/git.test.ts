import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { FolderPath } from "@earendil-works/pi-roam/v1";
import { create, directory, inspect, remove } from "../worktree-git.ts";

async function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "worktrees-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const cwd = join(dir, "demo app", "sub folder");
	mkdirSync(cwd, { recursive: true });
	const git = async (...args: string[]) =>
		execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
			cwd,
			encoding: "utf8",
			stdio: "pipe",
		}).replace(/\n$/, "");
	await git("init", "-qb", "main", "..");
	writeFileSync(join(cwd, "a"), "committed");
	writeFileSync(join(cwd, ".gitignore"), "ignored\n");
	await git("add", ".");
	await git("commit", "-qm", "init");
	await git("branch", "topic");
	writeFileSync(join(cwd, "a"), "dirty");
	const repo = await inspect(git, "project");
	const plan = { root: repo.root as FolderPath, mode: "new" as const, branch: "fix/cart", base: "", commit: repo.head };
	const made = await create(git, repo, plan);
	const target = { ...made, root: made.root as FolderPath };
	return { git, repo, target, plan, sub: join(target.root, repo.prefix) };
}

const unused = async () => true;
test("isolate edits, preserve the subdirectory and use a stable main checkout for existing branches", async (t) => {
	const { git, target, plan, sub } = await setup(t);
	assert.equal(readFileSync(join(sub, "a"), "utf8"), "committed");
	assert.equal(await git("branch", "--show-current"), "main");
	const linked = (...args: string[]) => git("-C", sub, ...args);
	const repo = await inspect(linked, "project");
	assert.equal(repo.prefix, "sub folder/");
	assert.equal(repo.parent, directory(plan.root, "project"));
	await assert.rejects(inspect(linked, "other"));
	const existing = { ...plan, root: target.root, mode: "existing" as const, branch: "topic" };
	await create(linked, repo, existing);
	await assert.rejects(create(linked, await inspect(linked, "project"), existing));
	await remove(git, "project", target, unused);
	assert.ok((await git("branch", "--list", plan.branch)).includes(plan.branch));
});

test("refuse stale plans and unsafe project paths", async (t) => {
	const { git, plan } = await setup(t);
	const repo = await inspect(git, "project");
	assert.throws(() => directory(plan.root, "../other"));
	for (const branch of ["-f", "../bad", "main", "HEAD"]) await assert.rejects(create(git, repo, { ...plan, branch }));
	await assert.rejects(create(git, repo, { ...plan, branch: "new", commit: "0".repeat(40) }));
});

test("reject locked, changed, ignored, untracked, hidden and stale checkouts", async (t) => {
	const { git, target, sub } = await setup(t);
	const reject = () => assert.rejects(remove(git, "project", target, unused));
	await assert.rejects(remove(git, "project", { ...target, head: "0".repeat(40) }, unused));
	await git("worktree", "lock", target.root);
	await reject();
	await git("worktree", "unlock", target.root);
	for (const name of ["ignored", "other"]) {
		writeFileSync(join(sub, name), "keep");
		await reject();
		rmSync(join(sub, name));
	}
	writeFileSync(join(sub, "a"), "changed");
	await reject();
	await git("-C", sub, "update-index", "--assume-unchanged", "a");
	await reject();
	assert.equal(readFileSync(join(sub, "a"), "utf8"), "changed");
});

test("a checked-out base can seed a new branch without switching either working tree", async (t) => {
	const { git, target, plan } = await setup(t);
	await git("-C", target.root, "commit", "--allow-empty", "-qm", "base only");
	const commit = await git("-C", target.root, "rev-parse", "HEAD");
	assert.notEqual(commit, plan.commit);
	const repo = await inspect(git, "project");
	const child = await create(git, repo, { ...plan, branch: "child", base: plan.branch, commit });
	assert.equal(await git("-C", child.root, "rev-parse", "HEAD"), commit);
	assert.equal(await git("-C", child.root, "branch", "--show-current"), "child");
	assert.equal(await git("-C", target.root, "branch", "--show-current"), plan.branch);
	assert.equal(await git("branch", "--show-current"), "main");
});
