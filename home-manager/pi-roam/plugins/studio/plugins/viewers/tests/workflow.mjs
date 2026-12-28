import { fixtureGit, reviewRoot, subset } from "../../../tests/review.mjs";
import { example } from "../../../review-sdk/tests/pdf.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdir, symlink, writeFile, mkdtemp, cp, rm } from "node:fs/promises";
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
	"studio",
	"without-threads",
	"phone",
	"explorer-only",
	"media",
	"annotated-media",
	"media-providers",
	"providers",
]) {
	test(`Explorer → viewer → review: ${mode}`, { skip: BROWSER_SKIP, timeout: 90000 }, async (t) => {
		const media = mode.includes("media");
		const names = ["explorer"];
		if (mode !== "explorer-only") names.push("changes", "viewers");
		if (!["explorer-only", "without-threads", "media"].includes(mode)) names.push("threads");
		if (mode === "studio") names.push("studio", "btw", "worktree-session");
		const suite = mode === "studio" && process.env.STUDIO_SUITE;
		const root = suite ? resolve(suite) : await subset(t, names);
		const plugins = [root];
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
					requires: ["local.viewers"],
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
				...(media ? { allowWarnings: "PDF.js uses its bundled handler" } : {}),
				viewport: mode === "phone" ? PHONE : DESKTOP,
				as: owner,
			},
			ctx,
		);
		t.after(() => ui.close(ctx));
		const { browser: b, server } = ui;
		const folder = join(server.home, "project");
		const nested = "src/nested #1.ts";
		const context = Array.from({ length: 30 }, (_, i) => `context ${i}\n`).join("");
		const suffix = mode === "providers" ? context : "";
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
			git("add", "example.ts", nested);
			git("commit", "-qm", "base");
			await writeFile(join(folder, "example.ts"), "const value = 2;\n" + suffix);
			await writeFile(join(folder, nested), "after\n" + tail);
			await writeFile(join(folder, "NOTES"), "other file");
			if (mode === "studio") await symlink("missing.ts", join(folder, "broken-link"));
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
		if (mode === "studio") await ui.open(`${base}?app=local.studio.app`);
		async function show(part) {
			if (mode !== "studio") return ui.open(`${base}/-/~side/${part}`);
			const button = `[data-studio-tool="${part}"]`;
			await visible(button);
			await b.click(button);
		}
		if (mode === "studio") {
			// Workbench should integrate without a manual Filer assignment or pi.json.
			await visible('[data-studio-lower="local.explorer.tree"]');
			await visible('[data-studio-tool="local.changes.navigator"]');
			assert.deepEqual(
				await b.evaluate(`Array.from(document.querySelectorAll('[data-studio-tool]'), el => el.dataset.studioTool).slice(0, 3)`),
				["local.explorer.tree", "local.changes.navigator", "pi.terminals.pane"],
			);
		} else await show("local.explorer.tree");
		if (media) {
			const pdf = '[data-explorer] button[title$="/sample.pdf"]';
			await visible(pdf);
			await b.click(pdf);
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
				const choose = async (label) =>
					b.evaluate(
						`(()=>{const s=document.querySelector('select[aria-label="Annotation tool"]');s.value=[...s.options].find(o=>o.textContent===${JSON.stringify(label)}).value;s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
					);
				await visible('select[aria-label="Annotation tool"]');
				await choose("Area");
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
					await b.click("[data-threads-batch]");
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
						`!!document.querySelector('[data-vcs-comment-form], [data-threads-batch], [aria-label="Select an area"]')`,
					),
					false,
				);
				const png = await b.evaluate(`document.querySelector('${canvas}').toDataURL().split(',')[1]`);
				await writeFile(join(folder, "sample.png"), Buffer.from(png, "base64"));
				await show("local.explorer.tree");
				const image = '[data-explorer] button[title$="/sample.png"]';
				await visible(image);
				await b.click(image);
				const raster = '[data-viewer-media="image"] canvas';
				await visible(raster);
				const before = await b.box(raster);
				await b.click('[aria-label="Zoom in"]');
				assert.ok((await b.box(raster)).width > before.width);
			}
			assert.deepEqual(b.errors, []);
			return;
		}
		const item = '[data-explorer] button[title$="/example.ts"]';
		await visible(item);
		if (mode === "studio") {
			await b.click('[data-explorer] button[title$="/broken-link"]');
			await visible("[data-threads-link-error]");
		}
		await b.click(item);
		if (mode === "studio")
			await b.wait(
				`document.querySelector('[data-explorer]')?.checkVisibility()&&!document.querySelector('[data-threads-link-error]')`,
			);
		if (mode === "explorer-only") {
			await b.wait(`document.body.innerText.includes('value')`);
			assert.deepEqual(b.errors, []);
			return;
		}
		await visible('[data-resource="file"]');
		if (mode !== "without-threads") {
			const line = '[data-resource="file"] [data-vcs-line="new:1"]';
			await visible('[data-resource="file"] [data-threads-batch]');
			await visible(line);
			if (mode === "providers") {
				await visible("[data-probe-note]");
				await visible("[data-probe-bookmark]");
				await b.wait(`document.body.innerText.includes('Invalid annotations: extension:probe.duplicate')`);
				const tool = 'select[aria-label="Annotation tool"]';
				await visible(tool);
				const choose = async (label) =>
					b.evaluate(
						`(()=>{const s=document.querySelector('${tool}'); s.value=[...s.options].find(o=>o.textContent===${JSON.stringify(label)}).value;s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
					);
				await choose("Bookmark");
				await b.click(line);
				await visible("[data-probe-finish]");
				await b.wait(
					`document.querySelector('${tool}').disabled && !document.querySelector('[data-vcs-comment-text]')`,
				);
				await b.click("[data-probe-finish]");
				await b.wait(`!document.querySelector('${tool}').disabled`);
				// Revoke a live tool, not the controller. Do not leak its selection to
				// Threads even though that is now the sole remaining writer.
				await b.click(line);
				await visible("[data-probe-finish]");
				await b.click('[data-probe-toggle="on"]');
				await b.wait(
					`!document.querySelector('[data-probe-finish], [data-vcs-comment-text]') && !document.querySelector('[data-resource="file"] header button:last-child').disabled`,
				);
				await b.click('[data-probe-toggle="off"]');
				await visible(tool);
				await choose("Comment");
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
			await visible("[data-vcs-thread]");
			if (mode === "providers") {
				await visible("[data-probe-note]");
				await visible("[data-probe-bookmark]");
				await b.wait(`!document.querySelector('[data-probe-finish]')`);
			}
			await b.click('[data-resource="file"]:has([data-vcs-thread]) [data-threads-batch]');
			await b.wait(`document.querySelector('[data-threads-inbox]')?.innerText.includes('review this value')`);
		} else await b.wait(`document.querySelector('[data-resource]')?.innerText.includes('value')`);
		if (mode === "providers") {
			await b.type("[data-threads-inbox] textarea", "not for the next batch");
			await b.evaluate(
				`[...document.querySelectorAll('[data-threads-inbox] button')].find(el=>el.textContent.trim()==='Clear').click()`,
			);
			await b.wait(`document.querySelector('[data-threads-inbox] textarea').value===''`);
		}
		if (mode === "coding") {
			await b.evaluate(
				`[...document.querySelectorAll('[data-threads-inbox] button')].find(b=>b.textContent.includes('example.ts')).click()`,
			);
			await visible('[data-resource="file"] [data-vcs-thread]');
		}
		await show("local.changes.navigator");
		if (mode === "without-threads") {
			const child = `[data-review-file="${nested}"]`;
			await visible(child);
			await b.click(child);
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('after')`);
			await b.click('[data-resource="diff"] [data-vcs-expand="down"]');
			await visible('[data-resource="diff"] [data-vcs-line="new:12"]');
			await b.reload();
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('after')`);
			await show("local.changes.navigator");
		}
		const changed = '[data-review-file="example.ts"]';
		await visible(changed);
		await b.click(changed);
		await visible('[data-resource="diff"]');
		if (mode === "without-threads")
			await b.wait(`document.querySelector('[data-resource="diff"]')?.innerText.includes('value')`);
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
		await b.click("[data-review-viewed]");
		await b.wait(`document.querySelector('[data-review-viewed]')?.getAttribute('aria-checked') === 'true'`);
		assert.deepEqual(b.errors, []);
	});
}
