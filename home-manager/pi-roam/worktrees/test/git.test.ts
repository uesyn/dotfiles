import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { cleanCheckout, markCheckout } from "../worktree-clean.ts";
import { destination, inspect, prepare } from "../worktree-git.ts";
import type { Plan } from "../worktrees.ts";

async function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "pi-worktree-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const root = join(dir, "demo app");
	const cwd = join(root, "sub folder");
	mkdirSync(cwd, { recursive: true });
	const git = async (...args: string[]) =>
		execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
			cwd,
			encoding: "utf8",
			stdio: "pipe",
		}).replace(/\n$/, "");
	await git("init", "-qb", "main", root);
	writeFileSync(join(cwd, "a"), "committed");
	await git("add", "a");
	await git("commit", "-qm", "init");
	await git("branch", "topic");
	writeFileSync(join(cwd, "a"), "dirty");
	const repo = await inspect(git);
	const plan: Plan = {
		root: repo.root,
		mode: "new",
		commit: repo.head,
		branch: "fix/cart",
		base: "",
		id: "abcd1234ffff",
		path: "",
	};
	return { git, repo, plan, cwd };
}

test("new branch isolates dirty files and keeps the project subpath", async (t) => {
	const { git, repo, plan, cwd } = await setup(t);
	assert.equal(repo.prefix, "sub folder/");
	const { root: target } = await prepare(git, plan);
	assert.equal(readFileSync(join(target, repo.prefix, "a"), "utf8"), "committed");
	assert.equal(readFileSync(join(cwd, "a"), "utf8"), "dirty");
	assert.equal(await git("branch", "--show-current"), "main");
	assert.equal(await git("-C", target, "branch", "--show-current"), "fix/cart");
	await assert.rejects(prepare(git, plan));
});

test("existing branch needs explicit sharing once checked out", async (t) => {
	const { git, plan } = await setup(t);
	const other: Plan = { ...plan, mode: "existing", branch: "topic" };
	const { root: path } = await prepare(git, other);
	await assert.rejects(prepare(git, other));
	await assert.rejects(prepare(git, { ...other, mode: "share", path: plan.root }));
	assert.equal((await prepare(git, { ...other, mode: "share", path })).root, path);
});

test("invalid and stale plans do not create worktrees", async (t) => {
	const { git, plan } = await setup(t);
	for (const change of [
		{ branch: "-f" },
		{ branch: "../bad" },
		{ branch: "main" },
		{ id: "../folder" },
		{ base: "missing" },
		{ commit: "0".repeat(40) },
	]) {
		await assert.rejects(prepare(git, { ...plan, ...change }));
	}
	assert.equal((await git("worktree", "list")).split("\n").length, 1);
});

test("moving twice creates sibling worktrees", () => {
	const sibling = destination("demo", "abcdef123456");
	assert.equal(destination(sibling, "123456abcdef"), "demo.pi-123456abcdef");
});

async function managed(t: TestContext) {
	const { git, plan } = await setup(t);
	const { root } = await prepare(git, plan);
	const checkout = (...args: string[]) => git("-C", root, ...args);
	const row = { root, token: "test-receipt", branch: plan.branch };
	await markCheckout(checkout, row.token);
	return { git, row, checkout, root };
}
const unused = async () => true;

test("ignored files need approval; changes invalidate a previous prompt", async (t) => {
	const { git, row, checkout, root } = await managed(t);
	const excludes = join(root, ".gitignore");
	writeFileSync(excludes, "local.env\n");
	await checkout("add", ".gitignore");
	await checkout("commit", "-qm", "ignore");
	writeFileSync(join(root, "local.env"), "sample");
	const prompt = await cleanCheckout(checkout, row, unused);
	assert.ok(typeof prompt === "object" && prompt.ignored && !prompt.changes);
	writeFileSync(join(root, "other"), "save me");
	assert.equal(await cleanCheckout(checkout, row, unused, prompt.snapshot), false);
	assert.equal(readFileSync(join(root, "other"), "utf8"), "save me");
	const both = await cleanCheckout(checkout, row, unused);
	assert.ok(typeof both === "object" && both.ignored && both.changes);
	assert.equal(await cleanCheckout(checkout, row, async () => false, both.snapshot), false);
	assert.equal(await cleanCheckout(checkout, row, unused, both.snapshot), true);
	assert.equal(await git("branch", "--list", row.branch, "--format=%(refname:short)"), row.branch);
});

test("locked, shared, replaced and switched worktrees stay", async (t) => {
	const { git, row, checkout, root } = await managed(t);
	assert.equal(await cleanCheckout(checkout, row, async () => false), false);
	await git("worktree", "lock", root);
	assert.equal(await cleanCheckout(checkout, row, unused), false);
	await git("worktree", "unlock", root);
	await checkout("switch", "topic");
	assert.equal(await cleanCheckout(checkout, row, unused), false);
	await git("worktree", "remove", root);
	await git("worktree", "add", root, row.branch);
	await markCheckout(checkout, "new-owner");
	assert.equal(await cleanCheckout(checkout, row, unused), false);
	assert.equal(await checkout("branch", "--show-current"), row.branch);
});
