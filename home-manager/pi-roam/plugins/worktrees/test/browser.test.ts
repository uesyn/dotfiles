import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	BROWSER_SKIP,
	DESKTOP,
	PHONE,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

for (const viewport of [DESKTOP, PHONE])
	test(
		`project menu starts an empty session; session pane moves it (${viewport.width})`,
		{ skip: BROWSER_SKIP, timeout: 65000 },
		async () => {
			const page = await openPage(
				{ plugins: [TEST_MODEL_PROVIDER, join(import.meta.dirname, "..")], viewport, as: owner },
				ctx,
			);
			const b = page.browser;
			try {
				const folder = join(page.server.home, "demo");
				await mkdir(folder);
				const git = (...args: string[]) =>
					execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
						cwd: folder,
						encoding: "utf8",
					});
				git("init", "-qb", "main");
				git("commit", "--allow-empty", "-qm", "initial");
				const db = await thingsStore(page.server.host, ctx);
				const provider = await testModelProvider(
					page.server,
					{ workspace: db.pi, by: page.as, script: ["reply"] },
					ctx,
				);
				const project = await db.makeWorkspace(
					{
						workspace: db.pi,
						kind: Project.name,
						name: "Demo",
						input: { folder, model: { provider, model: "faux-1", thinking: "off" } },
						by: { kind: "person", person: page.as.person },
					},
					ctx,
				);
				await page.open("/at/w/" + project);
				if (viewport === PHONE) await b.click("[data-coding-rail-open]");
				const click = async (text: string) => {
					const button = `Array.from(document.querySelectorAll('button,[role=menuitem]')).find(e => e.innerText.trim() === ${JSON.stringify(text)} && !e.disabled)`;
					await b.wait(`!!${button}`);
					await b.evaluate(`${button}.click()`);
				};
				await b.wait(`document.querySelector('[data-coding-more]')`);
				await b.evaluate(`document.querySelector('[data-coding-more]').click()`);
				await click("Worktrees");
				await click("New worktree");
				const branch = await b.evaluate<string>('document.querySelector("[data-worktree-name]").value');
				await click("Create and start session");
				await b.wait('document.querySelector("[data-coding-session]") && !document.querySelector("[data-worktrees]")');
				assert.ok(git("branch", "--list", branch).includes(branch));
				await b.click("[data-coding-add]");
				await b.click('[data-coding-add-item="local.worktrees.worktrees"]');
				await b.wait(`document.querySelector('[data-worktrees]')?.innerText.includes(${JSON.stringify(branch)})`);
				await b.click('[data-worktree-branch="main"]');
				await click("Move conversation");
				await b.wait(`document.querySelector('[data-worktree-branch="main"][data-worktree-current]')`);
				await b.click(`[data-worktree-branch="${branch}"]`);
				await click("Remove…");
				await b.wait(
					`document.querySelector('[data-worktrees] [role="checkbox"], [data-worktrees] input[type="checkbox"]')`,
				);
				await b.evaluate(
					`document.querySelector('[data-worktrees] [role="checkbox"], [data-worktrees] input[type="checkbox"]').click()`,
				);
				await click("Remove worktree");
				await b.wait(
					`document.querySelector('[data-worktree-branch="main"]') && !document.querySelector('[data-worktree-branch="${branch}"]')`,
				);
				assert.equal(git("worktree", "list").trim().split("\n").length, 1);
				assert.ok(git("branch", "--list", branch).includes(branch));
			} catch (error) {
				console.log(await b.evaluate("document.body.innerText.slice(-1000)"), page.server.pageErrors);
				throw error;
			} finally {
				await page.close(ctx);
			}
		},
	);
