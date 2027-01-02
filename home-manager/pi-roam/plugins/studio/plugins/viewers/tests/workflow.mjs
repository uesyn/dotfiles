import { route } from "../route.ts";
import { fixtureGit, reviewRoot, subset, workingDiff } from "../../../tests/review.mjs";
import { example } from "../../../review-sdk/tests/pdf.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdir, symlink, readFile, writeFile, mkdtemp, cp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	PHONE,
	openPage,
	owner,
	testHarness,
	TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";

for (const mode of [
	"coding",
	"studio-stage-phone",
	"studio-stage-desktop",
	"studio-phone",
	"studio-desktop",
	"studio-large-phone",
	"studio-large-desktop",
	"studio-tabs",
	"studio",
	"without-threads",
	"phone",
	"viewer-only",
	"media",
	"annotated-media",
	"media-providers",
	"providers",
]) {
	test(`Explorer → viewer → review: ${mode}`, { skip: BROWSER_SKIP, timeout: 90000 }, async (t) => {
		const media = mode.includes("media");
		const names = ["viewers"];
		if (mode !== "viewer-only") names.push("changes", "explorer");
		if (!["viewer-only", "without-threads", "media"].includes(mode)) names.push("threads");
		if (mode.startsWith("studio")) names.push("studio", "btw", "worktree-session");
		const suite = mode === "studio" && process.env.STUDIO_SUITE;
		const root = suite ? resolve(suite) : await subset(t, names);
		const plugins = [root];
		if (mode === "studio-tabs") {
			// In the isolated copy only, let the test delay and refuse one Undo.
			// All other calls, including the subsequent retry, use the real service.
			for (const name of ["surface.tsx", "document.tsx"]) {
				const file = join(root, "plugins/changes", name);
				const source = await readFile(file, "utf8");
				const staged = source.replaceAll("api.undo(", "(window.testUndo ?? api.undo)(");
				assert.notEqual(staged, source);
				await writeFile(file, staged);
			}
		}
		if (mode === "providers" || mode === "media-providers") {
			const dir = await mkdtemp(join(tmpdir(), "viewer-probe-"));
			t.after(() => rm(dir, { force: true, recursive: true }));
			await writeFile(
				join(dir, "plugin.json"),
				JSON.stringify({
					name: "local.annotation-probe",
					version: "0.1.0",
					title: "Annotation probe",
					description: "Test only",
					requires: ["uesyn.viewers"],
				}),
			);
			// Use the packed manifest for both the dependency and its install path.
			const [archive] = JSON.parse(
				execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", dir], {
					cwd: reviewRoot,
					encoding: "utf8",
				}),
			);
			await writeFile(
				join(dir, "package.json"),
				JSON.stringify({
					name: "test-annotation-probe",
					private: true,
					type: "module",
					dependencies: { [archive.name]: archive.version },
					peerDependencies: { "@earendil-works/pi-roam": "^1.12.0" },
				}),
			);
			await cp(join(import.meta.dirname, "probe.tsx"), join(dir, "web.tsx"));
			// Test what an external provider actually gets, not a hand-picked
			// subset of the contract's transitive imports. No registry access.
			const kit = join(dir, "node_modules", archive.name);
			await mkdir(kit, { recursive: true });
			execFileSync("tar", ["-xzf", join(dir, archive.filename), "--strip-components=1", "-C", kit]);
			plugins.push(dir);
		}
		const ui = await openPage(
			{
				plugins: [...plugins, TEST_MODEL_PROVIDER],
				...(media || mode === "studio" ? { allowWarnings: "PDF.js uses its bundled handler" } : {}),
				viewport: mode.endsWith("phone") ? PHONE : DESKTOP,
				as: owner,
			},
			ctx,
		);
		t.after(() => ui.close(ctx));
		const { browser: b, server } = ui;
		const folder = join(server.home, "project");
		const nested = "src/nested #1.ts";
		const wideTabs = Array.from({ length: 6 }, (_, i) => `src/${i}-review-with-a-long-filename-for-tab-overflow.ts`);
		const context = Array.from({ length: 30 }, (_, i) => `context ${i}\n`).join("");
		const suffix = ["providers", "studio-phone", "studio-desktop"].includes(mode) ? context : "";
		await mkdir(folder);
		if (media) {
			await writeFile(join(folder, "sample.pdf"), example());
			await writeFile(join(folder, "sample.png"), "");
		} else {
			const git = fixtureGit(folder);
			git("init", "-q", "-b", "topic");
			await writeFile(join(folder, "example.ts"), "const value = 1;\n" + suffix);
			await mkdir(join(folder, "src"));
			const tail = mode === "without-threads" ? Array.from({ length: 30 }, (_, i) => `context ${i}\n`).join("") : "";
			await writeFile(join(folder, nested), "before\n" + tail);
			if (mode.startsWith("studio-stage-")) {
				await writeFile(join(folder, "conflict.ts"), "base\n");
				git("add", "conflict.ts");
				await writeFile(join(folder, "deleted.ts"), "old\n");
				git("add", "deleted.ts");
			}
			git("add", "example.ts", nested);
			git("commit", "-qm", "base");
			if (mode.startsWith("studio-"))
				for (const title of [
					"Keep the review list visible on desktop while switching between files",
					"Display changes in the main panel",
					"Remove the combined review action and keep the current file open after confirmation",
					"Fix keyboard navigation in the file tree",
					"Show the active commit in the base picker",
				]) {
					git("commit", "--allow-empty", "-qm", title);
				}
			if (mode.startsWith("studio-stage-")) {
				git("checkout", "-qb", "other");
				await writeFile(join(folder, "conflict.ts"), "other\n");
				git("commit", "-qam", "other");
				git("checkout", "-q", "topic");
				await writeFile(join(folder, "conflict.ts"), "current\n");
				git("commit", "-qam", "current");
				assert.throws(() => git("merge", "other"));
				assert.ok(git("ls-files", "-u"));
			}
			await writeFile(join(folder, "example.ts"), "const value = 2;\n" + suffix);
			await writeFile(join(folder, nested), "after\n" + tail);
			if (mode.startsWith("studio-stage-")) {
				await writeFile(join(folder, "added.ts"), "added\n");
				git("add", "example.ts", "added.ts", nested);
				git("rm", "-q", "deleted.ts");
				await writeFile(join(folder, "example.ts"), "const value = 3;\n");
				await writeFile(join(folder, nested), "before\n");
			}
			if (mode === "studio-tabs") {
				for (const file of wideTabs) await writeFile(join(folder, file), "export const flag = true;\n".repeat(90));
				git("add", ...wideTabs);
			}
			await writeFile(join(folder, "NOTES"), mode.startsWith("studio-large-") ? ("x".repeat(63) + "\n").repeat(164000) : "other file");
			if (mode === "studio") {
				await symlink("missing.ts", join(folder, "broken-link"));
				await writeFile(join(folder, "sample.pdf"), example());
				await writeFile(join(folder, "wide.ts"), "// " + "x".repeat(600));
			}
		}
		const { pi, machine } = await server.host.root(
			async (c) => ({
				machine: (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
				pi: await (await c.get(Things, {})).pi({}, c),
			}),
			ctx,
		);
		const h = await testHarness(
			server,
			{ plugins: names.includes("threads") ? [root] : [], location: { machine, folder } },
			ctx,
		);
		t.after(() => h.close(ctx));
		const base = `/w/${pi}/${h.session}`;
		const visible = (selector) => b.wait(`document.querySelector('${selector}')?.checkVisibility()`);
		const tool = "[data-viewer-tool]";
		const chooseTool = async (id, label) => {
			const option = `[data-viewer-tool-option="${id}"]`;
			await visible(tool);
			await b.click(tool);
			await visible(option);
			await b.click(option);
			await b.wait(`document.querySelector('${tool}')?.getAttribute('aria-label') === 'Annotation tool: ${label}'`);
		};
		if (mode.startsWith("studio-")) {
			const mobile = mode === "studio-phone";
			const capture = async (name) => {
				const dir = process.env.REVIEW_SHOTS;
				if (!dir) return;
				await mkdir(dir, { recursive: true });
				await b.screenshot(join(dir, `${mode}-${name}.png`));
			};
			await ui.open(`${base}?app=uesyn.studio.app`);
			const explorer = "[data-explorer-mode]";
			await visible('[data-review-mode][aria-pressed="false"]');
			await capture("entry");
			assert.equal(
				await b.evaluate(
					`!!document.querySelector('[data-explorer] [data-review-mode],[data-studio-tool^="uesyn.changes."]')`,
				),
				false,
			);
			await b.click("[data-review-mode]");
			await visible("[data-review-mode-panel]");
			await b.wait(`document.querySelector('[data-review-mode]').getAttribute('aria-pressed')==='true'`);
			const item = '[data-review-path="example.ts"]';
			await visible(item);
			const notes = '[data-review-path="NOTES"]';
			await visible(`${notes} [data-git-status="untracked"]`);
			const compare = async (choice) => {
				await b.click("[data-review-target]");
				await b.click(`[data-review-choice="${choice}"]`);
				await visible(`[data-review-target="${choice}"]`);
			};
			if (mode.startsWith("studio-stage-")) {
				await visible(`${item} [data-stage="partial"]`);
				await visible('[data-review-path="added.ts"] [data-stage="staged"]');
				await visible('[data-stage="indexOnly"]');
				for (const scheme of ["light", "dark"]) {
					await b.colorScheme(scheme);
					assert.ok(await b.evaluate(`Array.from(document.querySelectorAll('[data-review-path]')).every(el => el.scrollWidth <= el.clientWidth + 1)`));
					assert.equal(await b.evaluate(`new Set([...document.querySelectorAll('[data-git-status]')].map(el => getComputedStyle(el).color)).size`), 3);
				}
				const conflict = '[data-review-path="conflict.ts"]';
				await visible(`${conflict} [data-stage="conflict"]`);
				assert.equal(await b.evaluate(`!!document.querySelector('${conflict} [data-review-check]')`), false);
				await b.click(`${conflict} [data-review-name]`);
				await visible('[data-vcs-line="new:1"]');
				await b.click('[data-vcs-line="new:1"]');
				await visible("[data-vcs-comment-text]");
				await b.type("[data-vcs-comment-text]", "Which side should we keep?");
				await b.click("[data-vcs-comment-save]");
				await visible("[data-vcs-thread]");
				await b.wait(`document.querySelector('[data-vcs-thread]').textContent.includes('Which side should we keep?')`);
				assert.equal(await b.evaluate(`!!document.querySelector('[data-review-confirm]')`), false);
				if (mode.endsWith("phone")) await b.click('[data-resource="review"] [data-review-back]');
				// Sending the comment can finish an agent turn and trigger a rescan.
				await b.click(`${item}:not([aria-disabled="true"]) [data-review-name]`);
				const value = (n) => b.wait(`document.querySelector('[data-resource="review"] [data-vcs-diff]')?.textContent.includes('value = ${n};')`);
				await value(3);
				await b.click('[data-review-diff="staged"]');
				await value(2);
				await b.click('[data-review-confirm]');
				await b.wait(`document.querySelector('[data-review-confirm]:enabled')?.textContent.includes('Undo')`);
				const progress = () => b.evaluate(`document.querySelector('[data-review-tree] progress').value`);
				assert.equal(await progress(), 0);
				await b.click('[data-review-diff="allChanges"]');
				await value(3);
				await b.wait(`document.querySelector('[data-review-confirm]:enabled')?.textContent.includes('Mark reviewed')`);
				await b.click('[data-review-diff="staged"]');
				await value(2);
				if (mode.endsWith("phone")) await b.click('[data-resource="review"] [data-review-back]');
				await visible(`${item}[data-review-state="new"]`);
				await b.click("[data-review-refine]");
				await b.click('[data-stage-filter="partlyStaged"]');
				await b.wait(`document.querySelector('[data-review-bulk]').textContent.includes('(2)')`);
				await b.click("[data-review-bulk]");
				await visible("[data-things-confirm-go]");
				await b.click("[data-things-confirm-go]");
				await b.wait(`document.querySelectorAll('[data-review-state="reviewed"]').length === 2`);
				assert.equal(await progress(), 2);
				if (!mode.endsWith("phone")) {
					await b.click('[data-review-dismiss="example.ts"]');
					await b.wait(`!document.querySelector('[data-review-tab="example.ts"]')`);
					assert.equal(await progress(), 2);
				}
				await compare("staged");
				await visible('[data-review-conflicts]');
				assert.equal(await b.evaluate(`!!document.querySelector('${conflict}')`), false);
				await visible(`${item}[data-review-state="reviewed"]`);
				await visible('[data-review-path="src/nested #1.ts"][data-review-state="reviewed"]');
				await visible('[data-review-path="added.ts"][data-review-state="new"]');
				return;
			}
			if (mode.startsWith("studio-large-")) {
				await b.click(`${notes} [data-review-name]`);
				await visible("[data-review-show-page]");
				assert.equal(await b.evaluate(`!!document.querySelector('[data-review-confirm]')`), false);
				await b.click("[data-review-show-page]");
				await visible('[data-vcs-line="new:1"]');
				for (const scheme of ["light", "dark"]) {
					await b.colorScheme(scheme);
					await visible("[data-review-pages]");
					assert.ok(await b.evaluate(`Array.from(document.querySelectorAll('[data-review-pages]')).every(el=>el.scrollWidth<=el.clientWidth+1)`));
				}
				// Jump directly to the last block. Unvisited text is present for
				// browser search, but intermediate line controls aren't mounted.
				const port = `document.querySelector('[data-resource="review"] [data-vcs-diffs]')`;
				const middle = `[data-vcs-line="new:3500"]`;
				for (const layout of ["unified", "split"]) {
					if (layout === "split") {
						await b.evaluate(`Array.from(${port}.querySelectorAll('button')).find(el=>el.textContent.trim()==='Split').click()`);
						await visible('[data-vcs-diff="split"]');
					}
					assert.equal(await b.evaluate(`!!${port}.querySelector('${middle}')`), false);
					assert.ok(await b.evaluate(`${port}.textContent.includes('x'.repeat(63)+'\\n'+'x'.repeat(63))`));
					const height = await b.evaluate(`${port}.scrollHeight`);
					await b.evaluate(`${port}.scrollTop=${height}`);
					await visible('[data-vcs-line="new:7692"]');
					assert.equal(await b.evaluate(`${port}.scrollHeight`), height);
					assert.equal(await b.evaluate(`!!${port}.querySelector('${middle}')`), false);
					await b.evaluate(`${port}.scrollTop=0`);
					await visible('[data-vcs-line="new:1"]');
				}
				await b.click("[data-review-next-page]");
				await visible('[data-vcs-line="new:7693"]');
				await b.click("[data-review-prev-page]");
				await visible('[data-vcs-line="new:1"]');
				return;
			}
			if (mode === "studio-phone" || mode === "studio-desktop") {
				const bulk = "[data-review-bulk]";
				const check = '[data-review-check="NOTES"]';
				await b.click(bulk);
				await visible("[data-things-confirm-cancel]");
				for (const scheme of ["dark", "light"]) {
					await b.colorScheme(scheme);
					await visible("[data-review-bulk-confirm]");
					await capture(`bulk-${scheme}`);
				}
				await b.click("[data-things-confirm-cancel]");
				await b.wait(`!document.querySelector('[data-things-confirm-go]')`);
				assert.equal(await b.evaluate(`document.querySelector('[data-review-tree] progress').value`), 0);
				await b.click("[data-review-refine]");
				await b.click('[data-git-filter="untracked"]');
				await b.wait(`document.querySelector('${bulk}').textContent.includes('(1)')`);
				await b.click(bulk);
				await visible("[data-review-bulk-confirm]");
				await b.click("[data-things-confirm-go]");
				await visible(`${notes}[data-review-state="reviewed"]`);
				await b.wait(`!document.querySelector('[data-things-confirm-go]') && document.querySelector('${bulk}').disabled`);
				assert.equal(await b.evaluate(`document.querySelector('[data-review-tree] progress').value`), 1);
				await b.click('[data-git-filter="all"]');
				await b.click("[data-review-refine]");
				await visible(item);
				await b.click(check);
				await visible(`${notes}[data-review-state="new"]`);
				await b.click(check);
				await visible(`${notes}[data-review-state="reviewed"]`);
				assert.equal(await b.evaluate(`!!document.querySelector('[data-resource="review"]')`), false);
				await b.click(check);
				await visible(`${notes}[data-review-state="new"]`);
			}
			if (mode === "studio-desktop") {
				await b.click("[data-review-refine]");
				await b.click('[data-git-filter="untracked"]');
				await b.wait(`!document.querySelector('${item}')`);
				await b.click(`${notes} [data-review-name]`);
				const preview = '[data-resource="review"]';
				await b.click(`${preview} [data-vcs-line="new:1"]`);
				await b.type(`${preview} [data-vcs-comment-text]`, "review new file");
				await b.wait(`document.querySelector('[data-review-target]').disabled`);
				await b.click(`${preview} [data-vcs-comment-save]`);
				await visible(`${preview} [data-vcs-thread]`);
				await b.wait(`!document.querySelector('[data-review-confirm]').disabled`);
				await b.click("[data-review-confirm]");
				await visible(`${notes}[data-review-state="reviewed"]`);
				await b.click('[data-git-filter="all"]');
				await visible(item);
				const withThreads = "[data-review-threaded]";
				await b.click(withThreads);
				await b.wait(`!document.querySelector('${item}')`);
				await visible(notes);
				assert.doesNotMatch(await b.evaluate(`document.querySelector('${notes}').innerText`), /With threads|1/);
				await b.click(withThreads);
				await b.click('[data-review-dismiss="NOTES"]');
			}
			await compare("staged");
			await b.wait(`!document.querySelector('${item}') && !document.querySelector('${notes}')`);
			await compare("latest");
			await visible(notes);
			await b.click("[data-review-include-untracked]");
			await visible('[data-review-target="tracked"]');
			await visible(item);
			await b.wait(`!document.querySelector('${notes}')`);
			if (mode === "studio-tabs") {
				const main = '[data-resource="review"]';
				const key = async (key, windowsVirtualKeyCode) => {
					for (const type of ["keyDown", "keyUp"])
						await b.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
				};
				const selected = async (path) => {
					await b.wait(`document.querySelector('${main} strong')?.textContent===${JSON.stringify(path)}`);
					await visible(`${main} [data-vcs-diff]`);
				};
				const folderRow = '[data-review-tree] [role="treeitem"][aria-expanded]';
				await b.click(folderRow);
				await b.wait(`!document.querySelector('[data-review-path="${nested}"]')`);
				await b.click(folderRow);
				await visible(`[data-review-path="${nested}"]`);
				await b.click(`${item} [data-review-name]`);
				await selected("example.ts");
				await b.click('[data-review-check="example.ts"]');
				await b.wait(`document.querySelector('${main} [data-review-confirm]')?.textContent.includes('Undo')`);
				// The undo reply may arrive before the refreshed list. The footer must
				// reopen the correct generation and allow confirming the same diff again.
				await b.wait(`!document.querySelector('${main} [data-review-confirm]').disabled`);
				await b.click(`${main} [data-review-confirm]`);
				await b.wait(`document.querySelector('[data-review-tree] progress').value===0`);
				await b.wait(
					`document.querySelector('${main} [data-review-confirm]:enabled')?.textContent.includes('Mark reviewed')`,
				);
				await b.click(`${main} [data-review-confirm]`);
				await b.wait(`document.querySelector('[data-review-tree] progress').value===1`);
				await b.evaluate(`document.querySelector('${item}').focus()`);
				await key("ArrowUp", 38);
				await b.wait(`document.activeElement.matches('[data-review-path="${nested}"]')`);
				await b.enter();
				await selected(nested);
				for (const scheme of ["light", "dark"]) {
					await b.colorScheme(scheme);
					await capture(scheme);
				}
				await b.evaluate(`document.querySelector('[data-review-tab="${nested}"]').focus()`);
				await key("ArrowLeft", 37);
				await b.wait(`document.activeElement.matches('[data-review-tab="example.ts"]')`);
				await b.enter();
				await selected("example.ts");
				await b.click(`[data-review-tab="${nested}"]`);
				await selected(nested);
				const checkbox = '[data-review-check="example.ts"]';
				await b.evaluate(`window.testUndo = () => new Promise((_, reject) => {
					delete window.testUndo;
					window.refuseUndo = () => reject(new Error('Test undo refused'));
				}); void 0`);
				await b.click(checkbox);
				await visible(`${item}[aria-disabled="true"]`);
				assert.equal(await b.evaluate(`document.querySelector('[data-review-path="${nested}"]').ariaDisabled`), "false");
				await b.evaluate(`document.querySelector('${item}').click()`);
				await b.click('[data-review-filter="new"]');
				await b.wait(`!document.querySelector('${item}')`);
				assert.equal(await b.evaluate(`document.querySelector('${main} strong').textContent`), nested);
				await b.evaluate(`window.refuseUndo()`);
				await b.wait(`document.querySelector('[data-review-workspace]').innerText.includes('Test undo refused')`);
				await b.click('[data-review-filter="all"]');
				await visible(`${item}[aria-disabled="false"]`);
				await b.click(checkbox);
				await b.wait(`document.querySelector('[data-review-tree] progress').value===0`);
				assert.equal(await b.evaluate(`document.querySelector('${main} strong').textContent`), nested);
				await b.click(checkbox);
				await b.wait(`document.querySelector('[data-review-tree] progress').value===1`);
				await selected(nested);
				await b.click('[data-review-dismiss="example.ts"]');
				await selected(nested);
				for (const path of wideTabs) {
					await b.click(`[data-review-path="${path}"]`);
					await selected(path);
				}
				const inView = async (path) =>
					b.wait(
						`(()=>{const box=document.querySelector('[data-review-tab="${path}"][aria-selected="true"]')?.parentElement.getBoundingClientRect();const left=document.querySelector('[data-review-tree]').getBoundingClientRect().right;return !!box && box.left>=left-1 && box.right<=document.querySelector('[data-review-mode-panel]').getBoundingClientRect().right+1})()`,
					);
				await inView(wideTabs.at(-1));
				await capture("overflow");
				const port = `${main} [data-vcs-diffs]`;
				await b.evaluate(`document.querySelector('${port}').scrollTop=360`);
				await b.wait(`document.querySelector('${port}').scrollTop===360`);
				await b.click("[data-review-close]");
				await visible('[data-review-mode][aria-pressed="false"]');
				await b.wait(`document.querySelector('[data-review-mode]').textContent.includes('Resume review')`);
				await b.click("[data-review-mode]");
				await selected(wideTabs.at(-1));
				await b.wait(`document.querySelector('${port}').scrollTop===360`);
				await b.click("[data-review-close]");
				await visible('[data-review-mode][aria-pressed="false"]');
				await writeFile(join(folder, wideTabs.at(-1)), "export const flag = false;\n".repeat(90));
				await b.click("[data-review-mode]");
				await selected(wideTabs.at(-1));
				await b.wait(`document.querySelector('${port}').textContent.includes('Showing the latest diff')`);
				assert.equal(await b.evaluate(`document.querySelector('${port}').scrollTop`), 0);
				await b.click(`[data-review-path="${nested}"]`);
				await selected(nested);
				await inView(nested);
				// The previously checked file is excluded. Marking the remaining
				// files must keep the active diff and its other tabs in place.
				await b.wait(`document.querySelector('[data-review-bulk]').textContent.includes('(${wideTabs.length + 1})')`);
				await b.click("[data-review-bulk]");
				await b.click("[data-things-confirm-go]");
				await b.wait(`document.querySelector('[data-review-tree] progress').position===1`);
				await selected(nested);
				await b.wait(`document.querySelector('${main} [data-review-confirm]:enabled')?.textContent.includes('Undo')`);
				assert.equal(await b.evaluate(`document.querySelectorAll('[data-review-tab]').length`), wideTabs.length + 1);
				assert.deepEqual(b.errors, []);
				return;
			}
			await b.click("[data-review-target]");
			const active = "[data-review-commit]";
			await visible(active);
			for (const scheme of ["light", "dark"]) {
				await b.colorScheme(scheme);
				await capture(`targets-${scheme}`);
			}
			await b.type("[data-review-picker] input", "keyboard");
			await b.wait(`document.querySelectorAll('[data-review-commit]').length===1`);
			// Escape clears the search before closing the picker.
			if (!mobile) {
				await b.escape();
				await b.wait(`document.querySelector('[data-review-picker] input')?.value === ''`);
				await b.type("[data-review-picker] input", "keyboard");
				await b.wait(`document.querySelectorAll('[data-review-commit]').length===1`);
			}
			await b.click("[data-review-commit]");
			await b.wait(
				`document.querySelector('[data-review-workspace]')?.innerText.includes('No changes in this comparison')`,
			);
			const commit = await b.evaluate(`document.querySelector('[data-review-target]').dataset.reviewTarget`);
			await b.click("[data-review-close]");
			await visible('[data-review-mode][aria-pressed="false"]');
			await b.click("[data-review-mode]");
			await visible(`[data-review-target="${commit}"]`);
			await compare("latest");
			await visible(notes);
			await b.click("[data-review-include-untracked]");
			await visible('[data-review-target="tracked"]');
			await visible(item);
			const refine = "[data-review-refine]";
			await b.click(refine);
			const search = '[data-review-tree] input[type="search"]';
			await visible(search);
			await b.type(search, "nested");
			await b.wait(`!document.querySelector('${item}')`);
			await visible('[data-review-path="src/nested #1.ts"]');
			await b.click('[data-review-tree] [aria-label="Clear search"]');
			await visible(item);
			await b.click(refine);
			await capture("list");
			await b.click('[data-review-filter="new"]');
			await b.click(`${item} [data-review-name]`);
			const main = '[data-resource="review"]';
			await visible(`${main} [data-vcs-diff]`);
			assert.equal(
				await b.evaluate(
					`!!document.querySelector('[data-explorer] [data-vcs-diff], [data-studio-drawer-view] [data-resource="review"]')`,
				),
				false,
			);
			if (mobile) await b.wait(`document.querySelector('${explorer}').getAttribute('aria-pressed')==='false'`);
			else await visible(item);
			for (const scheme of ["light", "dark"]) {
				await b.colorScheme(scheme);
				await visible(`${main} [data-review-confirm]`);
				assert.ok(
					await b.evaluate(
						`(()=>{const box=s=>document.querySelector(s).getBoundingClientRect();const head=box('[data-review-heading]'),foot=box('[data-review-footer]'),diff=box('[data-resource="review"] [data-vcs-diff]');return head.bottom<=diff.top&&diff.bottom<=foot.top&&foot.bottom<=innerHeight+1&&foot.right<=innerWidth+1;})()`,
					),
				);
				await capture(scheme);
			}
			const hasLine = (n) => `!!document.querySelector('${main} [data-vcs-line="new:${n}"]')`;
			assert.equal(await b.evaluate(hasLine(4)), true);
			assert.equal(await b.evaluate(hasLine(5)), false);
			await b.click(`${main} [data-vcs-expand="down"]`);
			await b.wait(hasLine(24));
			assert.equal(await b.evaluate(hasLine(25)), false);
			await b.click(`${main} [data-vcs-whole="off"]`);
			await b.wait(hasLine(31));
			await b.click(`${main} [data-vcs-whole="on"]`);
			await b.wait(`!(${hasLine(5)}) && ${hasLine(4)}`);
			await b.click(`${main} [data-review-confirm]`);
			await b.wait(`document.querySelector('${main} [data-review-confirm]')?.textContent.includes('Undo')`);
			assert.equal(await b.evaluate(`document.querySelector('${main} strong').textContent`), "example.ts");
			await b.click(`${main} [aria-label="Previous file"]`);
			await b.wait(`document.querySelector('${main} strong')?.textContent.includes('nested #1.ts')`);
			const chooseTab = async (path) => {
				if (mobile) await b.click("[data-review-tabs]");
				const tab = (mobile ? "[data-review-menu] " : "") + `[data-review-tab="${path}"]`;
				await visible(tab);
				await b.click(tab);
			};
			await chooseTab("example.ts");
			await b.wait(`document.querySelector('${main} strong')?.textContent==='example.ts'`);
			await b.click(`${main} [data-vcs-line="new:1"]`);
			await b.type(`${main} [data-vcs-comment-text]`, "draft across tabs");
			await b.wait(`document.querySelector('[data-review-close]').disabled`);
			if (mobile) {
				await b.evaluate(
					`new Promise(resolve=>{window.addEventListener('popstate',()=>resolve(true),{once:true});history.back()})`,
				);
				await b.wait(`document.querySelector('${main} [data-vcs-comment-text]')?.value==='draft across tabs'`);
			}
			await chooseTab("src/nested #1.ts");
			await visible(`${main} [data-vcs-diff]`);
			await chooseTab("example.ts");
			await b.wait(`document.querySelector('${main} [data-vcs-comment-text]')?.value==='draft across tabs'`);
			await b.click(`${main} [data-vcs-cancel]`);
			await b.wait(`!document.querySelector('[data-review-close]').disabled`);
			if (!mobile) {
				await b.click("[data-review-max]");
				await b.wait(`document.querySelector('[data-review-max]').getAttribute('aria-pressed')==='true'`);
			}
			await b.click("[data-review-close]");
			await b.wait(
				`!document.querySelector('[data-review-mode-panel]')&&!document.querySelector('[data-resource="review"]')`,
			);
			await b.click("[data-review-mode]");
			await visible('[data-review-target="tracked"]');
			await visible(`${main} [data-vcs-diff]`);
			await chooseTab("src/nested #1.ts");
			await b.wait(`document.querySelector('${main} strong')?.textContent.includes('nested #1.ts')`);
			if (mobile) await b.click(`${main} [data-review-back]`);
			await visible('[data-review-path="src/nested #1.ts"]');
			if (mobile) await b.click("[data-review-tabs]");
			const closeTab = (mobile ? "[data-review-menu] " : "") + '[data-review-dismiss="example.ts"]';
			await visible(closeTab);
			await b.click(closeTab);
			await b.wait(`!document.querySelector('[data-review-dismiss="example.ts"]')`);
			if (mobile) await b.escape();
			await b.wait(`document.querySelector('[data-review-filter="new"]').getAttribute('aria-pressed')==='true'`);
			await b.wait(`document.querySelector('progress').value===1`);
			assert.deepEqual(b.errors, []);
			return;
		}
		const show = (part) => ui.open(`${base}/-/~side/${part}`);
		const showFile = (name) => {
			const parts = route.format({ kind: "file", machine, path: join(folder, name) });
			return show(`uesyn.viewers.resource/${parts.map(encodeURIComponent).join("/")}`);
		};
		if (media) {
			await showFile("sample.pdf");
			const canvas = '[data-viewer-media="pdf"] canvas';
			await visible(canvas);
			await b.click('[aria-label="Next page"]');
			await b.wait(
				`document.querySelector('input[name=page]')?.value === '2' && document.querySelector('${canvas}')?.width>0`,
			);
			// The tool chooser and area hint change the canvas offset.
			const dragArea = async (held) => {
				const rect = await b.box(canvas);
				await b.drag(canvas, rect.x + 10, rect.y + rect.height - 10, held);
			};
			if (mode === "media-providers") {
				await chooseTool("extension:probe.area", "Area");
				await dragArea();
				await visible('[data-area-frozen="true"]');
				await b.click("[data-area-frozen]");
				await dragArea(async () => {
					await b.evaluate(`document.querySelector('[data-area-toggle]').click()`);
					await visible('[data-area-toggle="false"]');
				});
				await b.evaluate(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`);
				assert.equal(await b.evaluate(`!!document.querySelector('[data-vcs-comment-text],[data-area-frozen]')`), false);
			}

			await dragArea();
			if (mode === "annotated-media" || mode === "media-providers") {
				await b.wait(`document.body.innerText.includes('Include extracted text: Test')`);
				await b.type("[data-vcs-comment-text]", "Page two");
				await b.wait(`document.querySelector('input[name=page]').disabled`);
				await b.click("[data-vcs-comment-save]");
				await visible('button[title="Page two"]');
				// Repeat the same jump: the second navigation must not be lost to object equality.
				for (let attempt = 0; attempt < 2; attempt++) {
					if (mode === "media-providers" && attempt === 1) {
						await b.click("[data-area-go]");
						await b.wait(`document.querySelector('input[name=page]').value==='1'`);
					} else await b.click('[aria-label="Previous page"]');
					await b.click("[data-threads-list]");
					await visible("[data-threads-inbox]");
					await b.evaluate(
						`[...document.querySelectorAll('[data-threads-inbox] button')].find(b=>b.textContent.includes('sample.pdf')).click()`,
					);
					await b.wait(
						`document.activeElement?.title === 'Page two' && document.querySelector('input[name=page]').value === '2'`,
					);
				}
			} else {
				assert.equal(
					await b.evaluate(
						`!!document.querySelector('[data-vcs-comment-form], [data-threads-list], [aria-label="Select an area"]')`,
					),
					false,
				);
				const png = await b.evaluate(`document.querySelector('${canvas}').toDataURL().split(',')[1]`);
				await writeFile(join(folder, "sample.png"), Buffer.from(png, "base64"));
				await showFile("sample.png");
				const raster = '[data-viewer-media="image"] canvas';
				await visible(raster);
				const before = await b.box(raster);
				await b.click('[data-resource="file"]:has([data-viewer-media="image"]) [aria-label="Zoom in"]');
				assert.ok((await b.box(raster)).width > before.width);
			}
			assert.deepEqual(b.errors, []);
			return;
		}
		const item = '[data-explorer] button[title$="/example.ts"]';
		if (mode === "studio") {
			await ui.open(`${base}?app=uesyn.studio.app`);
			await visible("[data-review-mode]");
			await b.click("[data-explorer-mode]");
			await visible(item);
			await b.click('[data-explorer] button[title$="/broken-link"]');
			await visible("[data-threads-link-error]");
			await b.click(item);
			await b.wait(`!document.querySelector('[data-threads-link-error]')`);
		} else await showFile("example.ts");
		if (mode === "viewer-only") {
			await b.wait(`document.body.innerText.includes('value')`);
			assert.deepEqual(b.errors, []);
			return;
		}
		await visible('[data-resource="file"]');
		if (mode !== "without-threads") {
			const line = '[data-resource="file"] [data-vcs-line="new:1"]';
			await visible('[data-resource="file"] [data-threads-list]');
			await visible(line);
			if (mode === "providers") {
				await visible("[data-probe-note]");
				await visible("[data-probe-bookmark]");
				await b.wait(`document.body.innerText.includes('Invalid annotations: extension:probe.duplicate')`);
				await b.wait(`document.body.innerText.includes('probe.predicate unavailable')`);
				await chooseTool("extension:probe.bookmark", "Bookmark");
				await b.click(line);
				await visible("[data-probe-finish]");
				await b.wait(
					`document.querySelector('${tool}').matches(':disabled,[aria-disabled="true"]') && !document.querySelector('[data-vcs-comment-text]')`,
				);
				await b.click("[data-probe-finish]");
				await b.wait(`!document.querySelector('${tool}').matches(':disabled,[aria-disabled="true"]')`);
				// Revoke a live tool, not the controller. Do not leak its selection to
				// Threads even though that is now the sole remaining writer.
				await b.click(line);
				await visible("[data-probe-finish]");
				await b.click('[data-probe-toggle="on"]');
				await b.wait(
					`!document.querySelector('[data-probe-finish], [data-vcs-comment-text]') && !document.querySelector('[data-resource="file"] header button:last-child').disabled`,
				);
				await b.click('[data-probe-toggle="off"]');
				await chooseTool("review", "Comment");
			}
			await b.click(line);
			await b.type("[data-vcs-comment-text]", "review this value");
			if (mode === "studio") {
				await b.click('[data-explorer] button[title$="/NOTES"]');
				await b.wait(`document.body.innerText.includes('other file')`);
				await b.click(item);
				await b.wait(`document.querySelector('[data-vcs-comment-text]')?.value === 'review this value'`);
			}
			if (mode === "providers") {
				await writeFile(join(folder, "example.ts"), "changed while editing\n");
				await b.click("[data-vcs-comment-save]");
				await b.wait(
					`document.body.innerText.includes("File changed.") && !document.querySelector('[data-vcs-thread]')`,
				);
				await writeFile(join(folder, "example.ts"), "const value = 2;\n" + suffix);
			}
			await b.click("[data-vcs-comment-save]");
			await visible('[data-vcs-thread][data-state="open"]');
			if (mode === "providers") {
				await visible("[data-probe-note]");
				await visible("[data-probe-bookmark]");
				await b.wait(`!document.querySelector('[data-probe-finish]')`);
			}
			await b.click('[data-resource="file"]:has([data-vcs-thread]) [data-threads-list]');
			if (mode === "studio") {
				await b.click('[data-review-thread-file="example.ts"]');
				await b.wait(`!document.querySelector('[data-review-thread-file]')`);
			} else await b.wait(`document.querySelector('[data-threads-inbox]')?.innerText.includes('review this value')`);
		} else await b.wait(`document.querySelector('[data-resource]')?.innerText.includes('value')`);
		if (mode === "providers") {
			assert.equal(await b.evaluate(`!!document.querySelector('[data-threads-inbox] textarea')`), false);
			assert.equal(
				await b.evaluate(`document.querySelector('[data-threads-inbox]').innerText.includes('Drafts')`),
				false,
			);
		}
		if (mode === "coding") {
			await b.evaluate(
				`[...document.querySelectorAll('[data-threads-inbox] button')].find(b=>b.textContent.includes('example.ts')).click()`,
			);
			await visible('[data-resource="file"] [data-vcs-thread]');
		}
		if (mode === "studio") {
			const wide = '[data-explorer] button[title$="/wide.ts"]';
			const lines = `Array.from(document.querySelectorAll('[data-explorer] [data-vcs-diff]')).find(node => node.checkVisibility())`;
			await b.click(wide);
			await b.wait(`${lines}?.textContent.includes('x'.repeat(100))`);
			await b.evaluate(`${lines}.scrollLeft = 180`);
			await b.wait(`${lines}.scrollLeft === 180`);
			await b.click('[data-explorer] button[title$="/sample.pdf"]');
			await b.click('[data-explorer] [aria-label="Next page"]');
			await b.click('[data-explorer] [aria-label="Zoom in"]');
			await b.click("[data-explorer-close]");
			await visible('[data-explorer-mode][aria-pressed="false"]');
			await b.click("[data-explorer-mode]");
			await visible('[data-explorer] [data-viewer-media="pdf"] canvas');
			assert.equal(await b.evaluate(`document.querySelector('[data-explorer] input[name=page]').value`), "2");
			assert.ok(await b.evaluate(`document.querySelector('[data-explorer]').innerText.includes('125%')`));
			await b.click(wide);
			await b.wait(`${lines}?.scrollLeft === 180`);
			await b.click("[data-explorer-close]");
			await b.click("[data-review-mode]");
			await b.click('[data-review-path="example.ts"]');
			await visible('[data-resource="review"] [data-vcs-thread]');
			assert.deepEqual(b.errors, []);
			return;
		}
		if (mode === "without-threads") {
			await ui.open(`${base}/${workingDiff(machine, folder, nested)}`);
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('after')`);
			await b.click('[data-resource="diff"] [data-vcs-expand="down"]');
			await visible('[data-resource="diff"] [data-vcs-line="new:12"]');
			await b.reload();
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('after')`);
		}
		await ui.open(`${base}/${workingDiff(machine, folder, "example.ts")}`);
		// The restored nested comparison stays mounted in a hidden tab.
		const activeDiff = `[...document.querySelectorAll('[data-resource="diff"]')].find(el => el.checkVisibility())`;
		if (mode === "without-threads") await b.wait(`${activeDiff}?.innerText.includes('value')`);
		else await visible('[data-resource="diff"] [data-vcs-thread]');
		if (mode === "providers") {
			await visible('[data-resource="diff"] [data-probe-note]');
			await b.type('[data-probe-hidden="unavailable"]', "still editing");
			await b.click('[data-resource="diff"] [data-vcs-expand="down"]');
			await b.wait(`document.querySelector('[data-probe-hidden="inline"]')?.value==='still editing'`);
			await b.click('[data-resource="diff"] [data-vcs-line="old:1"]');
			await b.type('[data-resource="diff"] [data-vcs-comment-text]', "keep draft");
			await b.evaluate(
				`[...document.querySelectorAll('[data-resource="diff"] button')].find(el=>el.textContent.includes('Split')).click()`,
			);
			await b.wait(`document.querySelector('[data-vcs-diff="split"] [data-vcs-comment-text]')?.value==='keep draft'`);
			await b.click('[data-resource="diff"] [data-vcs-cancel]');
			await b.click('[data-resource="diff"] [data-vcs-edit]');
			await b.type('[data-resource="diff"] [data-vcs-comment-text]', "still here");
			await b.evaluate(
				`[...document.querySelectorAll('[data-resource="diff"] button')].find(el=>el.textContent.includes('Unified')).click()`,
			);
			await b.wait(
				`document.querySelector('[data-vcs-diff="unified"] [data-vcs-comment-text]')?.value.includes('still here')`,
			);
			await b.click('[data-resource="diff"] [data-vcs-cancel]');
		}
		if (mode === "coding") {
			// Right-click the inactive file. Copy the menu's path, not the active tab's.
			await b.evaluate(`navigator.clipboard.writeText = async path => { window.copiedPath = path }`);
			await b.evaluate(`[...document.querySelectorAll('[data-pane-title]')].find(el => el.textContent === 'example.ts')
				.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))`);
			const copy = '[data-tab-action="uesyn.viewers.copy-path"]';
			await visible(copy);
			await b.click(copy);
			await b.wait(`window.copiedPath !== undefined`);
			assert.equal(await b.evaluate(`window.copiedPath`), join(folder, "example.ts"));
			await b.click('[data-resource="diff"] [data-vcs-line="old:1"]');
			await b.type('[data-resource="diff"] [data-vcs-comment-text]', "old value");
			await b.wait(`document.querySelector('[data-resource="diff"] header button')?.disabled`);
			await b.click('[data-resource="diff"] [data-vcs-comment-save]');
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('old value')`);
			await b.click('[data-resource="diff"] [data-vcs-open-file]');
			await visible('[data-resource="file"] [data-threads-open-changes]');
			await b.click('[data-resource="file"] [data-threads-open-changes]');
			await visible('[data-resource="diff"]');
		}
		for (const scheme of ["light", "dark"]) {
			await b.colorScheme(scheme);
			await b.wait(`!!${activeDiff}`);
			assert.equal(await b.evaluate(`document.querySelector('[data-review-viewed]') === null`), true);
		}
		if (["coding", "phone", "without-threads"].includes(mode)) {
			await show("uesyn.changes.review");
			await visible("[data-review-mode]");
			await b.click("[data-review-mode]");
			const path = '[data-review-path="example.ts"]';
			await visible(path);
			const review = "[data-review-workspace]";
			await visible("[data-review-target]");
			assert.equal(await b.evaluate(`document.querySelector('${review} progress').max`), 3);
			for (const scheme of ["light", "dark"]) {
				await b.colorScheme(scheme);
				assert.ok(
					await b.evaluate(`(() => {
					const row = document.querySelector('${path}');
					return row.querySelector('[data-git-status]').dataset.gitStatus === 'modified' &&
					[row.parentElement, document.querySelector('${review}')].every(el => el.scrollWidth <= el.clientWidth + 1);
				})()`),
				);
			}
			await b.click(path);
			const main = '[data-resource="review"]';
			await visible(`${main} [data-vcs-diff="unified"]`);
			assert.equal(await b.evaluate(`!!document.querySelector('[data-review-tree] [data-vcs-diff]')`), false);
			if (mode === "coding") {
				await b.click(`${main} [data-vcs-line="new:1"]`);
				await b.type(`${main} [data-vcs-comment-text]`, "review this version");
				await b.click(`${main} [data-vcs-comment-save]`);
				await b.wait(`document.querySelector('${main}').innerText.includes('review this version')`);
				await b.click(`${main} [aria-label="Previous file"]`);
				await b.wait(`document.querySelector('${main} strong')?.textContent.includes('nested #1.ts')`);
				await b.click("[data-review-mode-panel] [data-threads-list]");
				await visible('[data-review-thread-file="example.ts"]');
				await b.click('[data-review-thread-file="example.ts"]');
				await b.wait(`document.querySelector('${main} strong')?.textContent==='example.ts'`);
			}
			await b.wait(`!document.querySelector('[data-review-confirm]').disabled`);
			await writeFile(join(folder, "example.ts"), "const value = 3;\n");
			await b.click(mode === "coding" ? "[data-review-recheck]" : "[data-review-confirm]");
			await visible("[data-review-stale]");
			assert.equal(await b.evaluate(`document.querySelector('[data-review-confirm]').disabled`), true);
			await b.click("[data-review-stale] button");
			await b.wait(`!document.querySelector('[data-review-confirm]').disabled`);
			await b.click("[data-review-confirm]");
			await b.wait(`document.querySelector('[data-review-confirm]')?.textContent.includes('Undo')`);
			if (mode === "phone") await b.click(`${main} [data-review-back]`);
			await visible(`[data-review-state="reviewed"]${path}`);
			await writeFile(join(folder, "example.ts"), "const value = 4;\n");
			await b.click("[data-review-refresh]");
			await visible(`[data-review-state="again"]${path}`);
			await visible('[role="treeitem"][aria-level="2"][data-review-path="src/nested #1.ts"]');
			await b.click('[data-review-filter="new"]');
			await visible(`[data-review-state="again"]${path}`);
			await b.click(path);
			await visible(`${main} [data-review-stale] button`);
			await b.click(`${main} [data-review-stale] button`);
			await b.wait(`!document.querySelector('${main} [data-review-confirm]').disabled`);
			await b.click(`${main} [data-review-confirm]`);
			await b.wait(`document.querySelector('${main} [data-review-confirm]')?.textContent.includes('Undo')`);
			assert.equal(await b.evaluate(`document.querySelector('${main} strong').textContent`), "example.ts");
			await b.click(`${main} [aria-label="Previous file"]`);
			await b.wait(`document.querySelector('${main} strong')?.textContent.includes('nested #1.ts')`);
			if (mode === "phone") await b.click(`${main} [data-review-back]`);
			await b.click('[data-review-filter="all"]');
			await b.wait(`!document.querySelector('[data-review-target]').disabled`);
			const git = fixtureGit(folder);
			git("add", "NOTES");
			git("commit", "-qam", "latest changes");
			const head = git("rev-parse", "HEAD");
			await b.click("[data-review-target]");
			await visible(`[data-review-commit="${head}"]`);
			await b.click(`[data-review-commit="${head}"]`);
			await visible(`[data-review-target="${head}"]`);
			await visible('[data-review-path="NOTES"][data-review-state="new"]');
			await b.click("[data-review-target]");
			await b.click('[data-review-choice="latest"]');
			await b.wait(`document.querySelector('${review}')?.innerText.includes('No changes in this comparison')`);
		}
		assert.deepEqual(b.errors, []);
	});
}
