import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { FolderPath } from "@earendil-works/pi-roam/v1";
import { checkIndex, create, directory, inspect, remove, type Run } from "../worktree-git.ts";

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
	const plan = {
		root: repo.root as FolderPath,
		mode: "new" as const,
		branch: "fix/cart",
		base: "",
		commit: repo.head,
	};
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
	// A specific base, not the source checkout's current branch, was recorded.
	await assert.rejects(
		remove(git, "project", { ...child, root: child.root as FolderPath }, unused, "main"),
		/recorded base/,
	);
	await remove(
		(...args) => git("-C", target.root, ...args),
		"project",
		{ ...child, root: child.root as FolderPath },
		unused,
		plan.branch,
	);
	assert.equal(await git("branch", "--list", "child"), "");
});

test("only delete an opted-in plugin branch merged into its recorded base", async (t) => {
	const { git, target, plan } = await setup(t);
	await assert.rejects(remove(git, "project", target, unused, "topic"), /recorded base/);
	await assert.rejects(
		remove(git, "project", target, async () => false, "main"),
		/in use/,
	);
	await remove(git, "project", target, unused, "main");
	assert.equal(await git("branch", "--list", plan.branch), "");
	const repo = await inspect(git, "project");
	const existing = await create(git, repo, { ...plan, branch: "topic", mode: "existing" });
	await assert.rejects(
		remove(git, "project", { ...existing, root: existing.root as FolderPath }, unused, "main"),
		/recorded base/,
	);
	assert.equal(await git("-C", existing.root, "branch", "--show-current"), "topic");
});

test("unmerged commits block branch deletion even if another branch contains them", async (t) => {
	const { git, target } = await setup(t);
	await git("-C", target.root, "commit", "-qm", "new work", "--allow-empty");
	const head = await git("-C", target.root, "rev-parse", "HEAD");
	await git("branch", "-f", "topic", head);
	for (const base of ["main", "topic"])
		await assert.rejects(remove(git, "project", { ...target, head }, unused, base), /recorded base/);
	await remove(git, "project", { ...target, head }, unused);
	assert.equal(await git("rev-parse", target.branch), head);
});

test("a changed ref after worktree removal prevents the second operation", async (t) => {
	const { git, target } = await setup(t);
	const race = async (...args: string[]) => {
		const answer = await git(...args);
		if (args[0] === "worktree" && args[1] === "remove") {
			await git("commit", "--allow-empty", "-qm", "changed");
			await git("branch", "-f", target.branch, "HEAD");
		}
		return answer;
	};
	await assert.rejects(remove(race, "project", target, unused, "main"), /Worktree removed/);
	assert.equal(await git("rev-parse", target.branch), await git("rev-parse", "HEAD"));
});

test("session removal skips file scans but rechecks usage and locks", async (t) => {
	const { git, target, sub } = await setup(t);
	writeFileSync(join(sub, "ignored"), "discard");
	writeFileSync(join(sub, "a"), "stage");
	await git("-C", sub, "add", "a");
	const guarded = async (...args: string[]) => {
		assert.ok(!args.includes("status") && !args.includes("hash-object"));
		return git(...args);
	};
	let calls = 0;
	await assert.rejects(remove(guarded, "project", target, async () => ++calls === 1, undefined, "discard"), /in use/);
	await git("worktree", "lock", target.root);
	await assert.rejects(remove(guarded, "project", target, unused, undefined, "discard"), /Protected checkout/);
	await git("worktree", "unlock", target.root);
	await remove(guarded, "project", target, unused, undefined, "discard");
});


test("index checks handle split records and reject hidden, nested or truncated entries", async (t) => {
	const { git, target, sub } = await setup(t);
	const streamed: Run = async () => assert.fail("expected streaming");
	let suffix = "";
	streamed.stream = async (args, consume) => {
		for (const char of (await git(...args)) + suffix) consume(char);
	};
	await checkIndex(streamed, target.root);
	suffix = "H 100644 incomplete";
	await assert.rejects(checkIndex(streamed, target.root));
	suffix = "";
	await git("-C", sub, "update-index", "--assume-unchanged", "a");
	await assert.rejects(checkIndex(streamed, target.root));
	await git("-C", sub, "update-index", "--no-assume-unchanged", "a");
	await git("-C", sub, "update-index", "--add", "--cacheinfo", `160000,${target.head},module`);
	await assert.rejects(checkIndex(streamed, target.root));
});
