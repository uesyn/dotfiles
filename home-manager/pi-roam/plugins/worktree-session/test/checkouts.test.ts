import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listCheckouts } from "../checkouts.ts";

test("lists external, locked, detached and missing worktrees from a linked checkout", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "checkouts-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const main = join(dir, "main");
	const linked = join(dir, "external checkout");
	const missing = join(dir, "gone");
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
			encoding: "utf8",
		});
	git("init", "-qb", "main", main);
	git("-C", main, "commit", "--allow-empty", "-qm", "initial");
	git("-C", main, "worktree", "add", "-q", "--detach", "--lock", "--reason", "keep me", linked);
	git("-C", main, "worktree", "add", "-q", "-b", "topic", missing);
	rmSync(missing, { recursive: true });
	const rows = await listCheckouts(async (...args) => git("-C", linked, ...args));
	assert.equal(rows.length, 3);
	assert.equal(rows[0]!.main, true);
	assert.equal(rows[0]!.branch, "main");
	const detached = rows.find((row) => row.branch === null);
	assert.ok(detached?.locked && !detached.main && detached.head === rows[0]!.head);
	assert.ok(rows.find((row) => row.branch === "topic")?.prunable);
});

test("rejects a truncated result rather than reporting an incomplete list", async () => {
	await assert.rejects(
		listCheckouts(async () => "worktree incomplete\0"),
		/Incomplete/,
	);
});
