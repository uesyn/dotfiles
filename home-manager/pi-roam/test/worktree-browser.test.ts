import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	openPage,
	owner,
	BROWSER_SKIP,
	DESKTOP,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

for (const viewport of [DESKTOP, PHONE])
	test(
		`start, switch worktrees and change repository ${viewport.width}`,
		{ skip: BROWSER_SKIP, timeout: 65000 },
		async () => {
			const dir = mkdtempSync(join(tmpdir(), "pi-wt-"));
			const folder = join(dir, "demo");
			mkdirSync(folder);
			const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
			git("init", "-q", "-b", "main");
			writeFileSync(join(folder, "a"), "old");
			git("add", "a");
			git("-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "commit", "-qm", "init");
			git("branch", "second");
			writeFileSync(join(folder, "a"), "dirty");
			const page = await openPage({ plugins: [TEST_MODEL_PROVIDER], viewport, as: owner }, ctx);
			const b = page.browser;
			try {
				const db = await thingsStore(page.server.host, ctx);
				const provider = await testModelProvider(
					page.server,
					{ workspace: db.pi, by: page.as, script: ["reply here"] },
					ctx,
				);
				const project = await db.makeWorkspace(
					{
						kind: "pi.coding.project",
						workspace: db.pi,
						name: "Demo",
						input: { folder, model: { provider, model: "faux-1", thinking: "off" } },
						by: { kind: "person", person: page.as.person },
					},
					ctx,
				);
				await page.open("/at/w/" + project);
				await b.wait('!!document.querySelector("[data-message]")');
				const choose = async (prefix: string) => {
					const selector = `[data-command-row^="${prefix}"]`;
					await b.wait(`!!document.querySelector(${JSON.stringify(selector)})`);
					await b.click(selector);
				};
				await b.click("[data-coding-start-change-folder]");
				await choose("New branch");
				await choose("HEAD · main");
				await choose("Create branch and worktree on send");
				await b.wait('document.querySelector("[data-coding-start-places]")?.innerText.includes("New worktree")');
				assert.equal(git("branch", "--list", "pi/*"), "");
				await b.type("[data-message]", "test");
				await b.click("[data-composer-send]");
				await b.wait('document.body.innerText.includes("reply here")');
				const branch = git("branch", "--list", "pi/*", "--format=%(refname:short)");
				assert.ok(branch.startsWith("pi/"));
				await b.wait(`document.body.innerText.includes(${JSON.stringify(branch)})`);
				assert.equal(git("branch", "--show-current"), "main");
				assert.equal(readFileSync(join(folder, "a"), "utf8"), "dirty");
				const target = git("worktree", "list", "--porcelain")
					.split("\n")
					.find((l) => l.startsWith("worktree " + folder + ".pi-"))
					?.slice(9);
				assert.ok(target);
				assert.equal(readFileSync(join(target, "a"), "utf8"), "old");
				const session = await b.evaluate<import("@earendil-works/pi-roam/v1").WorkspaceId>(
					'document.querySelector("[data-coding-session]").dataset.codingSession',
				);
				await b.click("[data-sessions-location]");
				await choose("Existing branch");
				await choose("second");
				await choose("Create worktree and move");
				await b.wait('document.body.innerText.includes("Chat · second")');
				await b.click("[data-sessions-location]");
				await choose(branch);
				await choose("Use existing worktree");
				await b.wait(`document.body.innerText.includes(${JSON.stringify("Chat · " + branch)})`);
				// The same session can also move to an unrelated repository and branch there.
				const other = join(dir, "another");
				git("init", "-q", "-b", "unrelated", other);
				git(
					"-C",
					other,
					"-c",
					"core.hooksPath=/dev/null",
					"-c",
					"commit.gpgSign=false",
					"commit",
					"--allow-empty",
					"-qm",
					"init",
				);
				await b.click("[data-sessions-location]");
				await b.wait(`!!document.querySelector('[role="dialog"] input')`);
				await b.type('[role="dialog"] input', other);
				await choose("Use " + other);
				await b.wait('document.body.innerText.includes("Chat · unrelated")');
				await b.click("[data-sessions-location]");
				await choose("New branch");
				await choose("HEAD · unrelated");
				await b.type('[role="dialog"] input', "feature/custom");
				await choose("Create branch and worktree and move · feature/custom");
				await b.wait('document.body.innerText.includes("Chat · feature/custom")');
				assert.equal(git("-C", other, "branch", "--show-current"), "unrelated");
				assert.equal(
					await b.evaluate('document.querySelector("[data-coding-session]").dataset.codingSession'),
					session,
				);
				assert.equal(git("branch", "--show-current"), "main");
				const cancel = viewport === DESKTOP;
				writeFileSync(join(target, "a"), "uncommitted");
				if (cancel) {
					await db.setArchived({ workspace: session, parent: project, archived: true }, ctx);
					// Wait beyond a cleanup sweep. Both dirty and clean checkouts must survive.
					await new Promise((r) => setTimeout(r, 5500));
					assert.equal(await b.evaluate('!!document.querySelector("[data-worktree-cleanup]")'), false);
					assert.equal(readFileSync(join(target, "a"), "utf8"), "uncommitted");
					assert.ok(git("worktree", "list").includes("[second]"));
					assert.ok(git("-C", other, "worktree", "list").includes("[feature/custom]"));
				}
				await db.removeWorkspace({ workspace: session, parent: project }, ctx);
				await b.wait('!!document.querySelector("[data-worktree-cleanup]")');
				assert.ok(existsSync(target));
				await b.click(
					cancel
						? "[data-worktree-cleanup] [data-things-confirm-cancel]"
						: "[data-worktree-cleanup] [data-things-confirm-go]",
				);
				await b.wait('!document.querySelector("[data-worktree-cleanup]")');
				for (
					let i = 0;
					i < 60 &&
					(git("worktree", "list").includes("[second]") ||
						git("-C", other, "worktree", "list").includes("[feature/custom]"));
					i++
				)
					await new Promise((r) => setTimeout(r, 100));
				assert.equal(existsSync(target), cancel);
				if (cancel) assert.equal(readFileSync(join(target, "a"), "utf8"), "uncommitted");
				assert.ok(!git("worktree", "list").includes("[second]"));
				assert.ok(!git("-C", other, "worktree", "list").includes("[feature/custom]"));
				assert.ok(git("branch", "--list", branch));
			} finally {
				await page.close(ctx);
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);
