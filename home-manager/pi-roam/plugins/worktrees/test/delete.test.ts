import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, PHONE, openPage, owner, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { create, inspect } from "../worktree-git.ts";

for (const viewport of [DESKTOP, PHONE])
	test(`Delete with worktree: shared, dirty and local (${viewport.width})`, {
		skip: BROWSER_SKIP,
		timeout: 65000,
	}, async () => {
		const page = await openPage({ plugins: [join(import.meta.dirname, "..")], viewport, as: owner }, ctx);
		const b = page.browser;
		try {
			const folder = join(page.server.home, "demo") as FolderPath;
			await mkdir(folder);
			const git = async (...args: string[]) =>
				execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
					cwd: folder,
					encoding: "utf8",
				}).replace(/\n$/, "");
			await git("init", "-qb", "main");
			await writeFile(join(folder, ".gitignore"), "node_modules/\n");
			await git("add", ".gitignore");
			await git("commit", "-qm", "init");
			const db = await thingsStore(page.server.host, ctx);
			const by = { kind: "person" as const, person: page.as.person };
			const machine = await page.server.host.root(
				async (root) => (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
				ctx,
			);
			const project = await db.makeWorkspace(
				{ workspace: db.pi, kind: Project.name, name: "Demo", input: { folder }, by },
				ctx,
			);
			const repo = await inspect(git, project);
			const branch = "pi/dirty";
			const tree = await create(git, repo, { root: folder, base: "main", branch, commit: repo.head, mode: "new" });
			const note = join(tree.root, "note");
			await writeFile(note, "draft");
			// A typical dependency tree includes ignored files and symlinks.
			const modules = join(tree.root, "node_modules");
			await mkdir(modules);
			for (let i = 0; i < 1050; i++) await writeFile(join(modules, `${i}.js`), "export {};");
			await symlink("0.js", join(modules, "bin"));
			const make = (name: string, path: string) =>
				db.makeWorkspace(
					{
						workspace: project,
						kind: SessionWorkspace.name,
						name,
						input: { location: { kind: "folder", location: { folder: path, machine } } },
						by,
					},
					ctx,
				);
			await make("First", tree.root);
			const last = await make("Second", tree.root);
			await make("Local", folder);
			const click = async (label: string) => {
				const el = `Array.from(document.querySelectorAll('button,[role=menuitem]')).find(e=>e.innerText.trim()===${JSON.stringify(label)} && !e.disabled)`;
				await b.wait(`!!${el}`);
				await b.evaluate(`${el}.click()`);
			};
			async function menu(name: string) {
				await page.open(`/at/w/${name === "Second" ? last : project}`);
				if (viewport === PHONE) await b.click("[data-coding-rail-open]");
				const select = `document.querySelector('[data-coding-more][aria-label="Actions for ${name}"]')`;
				await b.wait(select);
				await b.evaluate(`${select}.click()`);
				await click("Delete with worktree…");
				await b.wait(`document.querySelector('[data-delete-session]')`);
			}
			const closed = () => b.wait(`!document.querySelector('[data-delete-session]')`);
			await menu("First");
			await b.wait(`document.querySelector('[data-delete-session]').innerText.includes('Session · Second')`);
			await b.evaluate(`document.querySelector('[data-delete-tree]').click()`);
			assert.equal(await b.evaluate(`!!document.querySelector('[data-discard]')`), false);
			await click("Delete session only");
			await closed();
			assert.equal(await readFile(note, "utf8"), "draft");
			await menu("Second");
			assert.equal(await b.evaluate(`!!document.querySelector('[data-discard-warning]')`), false);
			await b.wait(`document.querySelector('[data-delete-session]').innerText.includes('pi/dirty → main (merged)')`);
			await b.wait(`document.querySelector('[data-delete-session]').innerText.includes(${JSON.stringify(tree.root)})`);
			await b.click("[data-delete-tree]");
			await b.wait(`document.querySelector('[data-discard-warning]')?.innerText.includes('ignored files')`);
			assert.equal(await b.evaluate(`document.querySelector('[data-delete-session]').innerText.includes('0.js')`), false);
			await b.click("[data-delete-branch]");
			assert.equal(await b.evaluate(`!!document.querySelector('[data-delete-session] input[type=text]')`), false);
			await click("Delete");
			await closed();
			assert.equal(await git("branch", "--list", branch), "");
			assert.equal((await git("worktree", "list")).split("\n").length, 1);
			await menu("Local");
			await b.wait(`document.querySelector('[data-delete-session]').innerText.includes('Only the session')`);
			await click("Delete session only");
			await closed();
			assert.equal(await git("branch", "--show-current"), "main");
		} catch (error) {
			console.log(await b.evaluate("document.body.innerText.slice(-900)"), page.server.pageErrors);
			throw error;
		} finally {
			await page.close(ctx);
		}
	});
