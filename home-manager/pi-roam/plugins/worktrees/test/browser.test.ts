import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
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
import { create, inspect } from "../worktree-git.ts";

for (const viewport of [DESKTOP, PHONE])
	test(
		`New session, project menu and session pane (${viewport.width})`,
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
				await page.open(`/at/w/${project}`);

				const click = async (text: string, scope = "document") => {
					const button = `Array.from(${scope}.querySelectorAll('button,[role=menuitem]')).find(e => e.innerText.trim() === ${JSON.stringify(text)} && !e.disabled)`;
					await b.wait(`!!${button}`);
					await b.evaluate(`${button}.click()`);
				};
				const openStart = async () => {
					await b.wait(`!!document.querySelector('[data-coding-start-composer]')`);
					if (viewport === PHONE) await b.click("[data-coding-rail-open]");
					const menu = `document.querySelector('[data-coding-more][aria-label="Actions for Demo"]')`;
					await b.wait(menu);
					await b.evaluate(`${menu}.click()`);
					await click("New session with worktree…");
					await b.wait(`!!document.querySelector('[data-start-branch]')`);
				};
				await openStart();
				// A failed refresh must not silently switch an isolated session to Local.
				const refresh = () => b.click('[aria-label="Refresh branches"]');
				await rename(folder, `${folder}-away`);
				await refresh();
				await b.wait(
					`!document.querySelector('[data-start-branch]') && !document.body.innerText.includes('Checking folder…')`,
				);
				assert.equal(
					await b.evaluate(
						`Array.from(document.querySelectorAll('button')).find(e => e.innerText.trim() === 'Start session').disabled`,
					),
					true,
				);
				await rename(`${folder}-away`, folder);
				await refresh();
				await b.wait(`document.querySelector('[data-start-branch]')`);
				const startBranch = await b.evaluate<string>(`document.querySelector('[data-start-branch]').value`);
				for (const type of ["keyDown", "keyUp"])
					await b.call("Input.dispatchKeyEvent", {
						type,
						key: "Enter",
						code: "Enter",
						windowsVirtualKeyCode: 13,
						modifiers: 2,
					});
				await b.wait(`document.querySelector('[data-coding-session]')`);
				assert.equal(git("branch", "--show-current").trim(), "main");
				assert.ok(git("branch", "--list", startBranch).includes(startBranch));
				await page.open(`/at/w/${project}`);
				await openStart();
				await click("Local");
				await b.wait(`!document.querySelector('[data-start-branch]')`);
				await click("Start session");
				await b.wait(`document.querySelector('[data-coding-session]')`);
				assert.equal(git("worktree", "list").trim().split("\n").length, 2);
				await page.open(`/at/w/${project}`);
				if (viewport === PHONE) await b.click("[data-coding-rail-open]");
				await b.wait(`document.querySelector('[data-coding-more]')`);
				await b.evaluate(`document.querySelector('[data-coding-more]').click()`);
				await click("Worktrees");
				await b.wait(`document.querySelector('[data-worktrees]')`);
				await click("New worktree", `document.querySelector('[data-worktrees]')`);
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
				assert.equal(git("worktree", "list").trim().split("\n").length, 2);
				assert.ok(git("branch", "--list", branch).includes(branch));

				// Only unused checkouts appear. Mixed batches keep unmerged branches.
				const run = async (...args: string[]) => git(...args).replace(/\n$/, "");
				const repo = await inspect(run, project);
				for (const id of ["clean", "ahead"]) {
					const tree = await create(run, repo, {
						root: repo.root as FolderPath, mode: "new", branch: id, base: "main", commit: repo.head,
					});
					if (id === "ahead") git("-C", tree.root, "commit", "--allow-empty", "-qm", "keep");
				}
				await b.click('[data-worktrees] [aria-label="Refresh"]');
				await click("Clean up…");
				await b.wait(`document.querySelectorAll('[data-clean-root]').length === 2`);
				for (const index of [0, 1])
					await b.evaluate(`document.querySelectorAll('[data-clean-root]')[${index}].click()`);
				await b.wait(`document.querySelectorAll('[data-clean-root][aria-checked="true"]').length === 2`);
				await b.click('[data-clean-branches]');
				await b.click('[data-clean-confirm]');
				await click("Clean up");
				await b.wait(`document.querySelector('[data-worktree-branch="main"]')`);
				assert.equal(git("branch", "--list", "clean"), "");
				assert.ok(git("branch", "--list", "ahead").includes("ahead"));
				assert.equal(git("worktree", "list").trim().split("\n").length, 2);

				// Switching projects reloads defaults and rechecks the new folder.
				const plain = join(page.server.home, "plain");
				await mkdir(plain);
				const other = await db.makeWorkspace(
					{
						workspace: db.pi,
						kind: Project.name,
						name: "Plain",
						input: { folder: plain, model: { provider, model: "faux-thinking", thinking: "high" } },
						by: { kind: "person", person: page.as.person },
					},
					ctx,
				);
				await page.open(`/at/w/${project}`);
				await openStart();
				await b.click("[data-start-project]");
				await b.click(`[data-pick-option="${other}"]`);
				await b.wait(
					`document.body.innerText.includes('Local only') && document.body.innerText.includes('faux-thinking') && document.body.innerText.includes('high')`,
				);
				assert.equal(await b.evaluate(`!!document.querySelector('[data-start-branch]')`), false);
			} catch (error) {
				console.log(await b.evaluate("document.body.innerText.slice(-1000)"), page.server.pageErrors);
				throw error;
			} finally {
				await page.close(ctx);
			}
		},
	);
