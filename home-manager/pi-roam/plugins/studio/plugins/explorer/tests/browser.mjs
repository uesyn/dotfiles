import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, PHONE, openPage, owner, TEST_MODEL_PROVIDER, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { studioRoot } from "../../studio/tests/fixtures/studio.mjs";
import { dragDivider } from "../../studio/tests/fixtures/divider.mjs";
import { fixtureGit } from "../../../tests/review.mjs";

for (const viewport of [DESKTOP, PHONE]) {
	const phone = viewport === PHONE;
	const layout = phone ? "phone" : "desktop";
	test(`Explorer resumes file tabs and reads the working tree (${layout})`, { skip: BROWSER_SKIP }, async (t) => {
		const ui = await openPage({ plugins: [studioRoot, TEST_MODEL_PROVIDER], as: owner, viewport }, ctx);
		t.after(() => ui.close(ctx));
		const { server, browser: b } = ui;
		const name = "abcdef012345";
		const folder = join(server.home, name);
		await mkdir(join(folder, "src"), { recursive: true });
		await symlink("src", join(folder, "directory-link"));
		const file = join(folder, "src", "main.ts");
		await writeFile(file, "export const value = 1;");
		const git = fixtureGit(folder);
		git("init", "-q");
		git("add", ".");
		git("commit", "-qm", "Initial");
		const contents = (n) => `export const value = ${n};\n` + "// long file\n".repeat(100);
		await writeFile(file, contents(2));
		await writeFile(join(folder, "NOTES"), "untracked text");
		const { pi, machine } = await server.host.root(async (context) => ({
			machine: (await context.get(OneThing, { kind: ThisDevice.name })).thing.value,
			pi: await (await context.get(Things, {})).pi({}, context),
		}), ctx);
		const h = await testHarness(server, { plugins: [studioRoot], location: { machine, folder } }, ctx);
		t.after(() => h.close(ctx));
		await ui.open(`/w/${pi}/${h.session}?app=uesyn.studio.app`);
		const launch = "[data-explorer-mode]";
		const panel = "[data-explorer-mode-panel]";
		const tab = (name) => `[role=tab][data-explorer-tab$="/${name}"]`;
		const port = `Array.from(document.querySelectorAll('[data-explorer] [data-resource="file"]')).find(el => el.checkVisibility())`;
		const row = (file) => `[data-explorer] [role=treeitem][title$="/${file}"]`;
		const visible = (selector) => `!!document.querySelector('${selector}')?.checkVisibility()`;
		await b.wait(visible(launch));
		assert.equal(await b.evaluate(`!!document.querySelector('[data-studio-tool="uesyn.explorer.tree"], [data-studio-filer]')`), false);
		await b.click(launch);
		await b.wait(visible(row("src")));
		const divider = '[data-explorer] [role="separator"]';
		if (!phone) {
			const before = await b.box(divider);
			await dragDivider(b, divider, before.x + 80, before.y + 100);
			await b.wait(`document.querySelector('${divider}').getBoundingClientRect().x > ${before.x + 50}`);
		}
		const width = phone ? null : (await b.box(divider)).x;
		await b.click(row("directory-link"));
		await b.wait(visible("[data-threads-link-error]"));
		await b.click(row("src"));
		await b.wait(visible(row("main.ts")));
		for (const selector of ["[data-threads-hidden]", "[data-threads-refresh]"]) {
			assert.equal(await b.evaluate(visible(`[data-explorer] ${selector}`)), true);
		}
		assert.equal(await b.evaluate(`document.querySelector('[data-explorer]').innerText.includes('${name}')`), false);
		assert.equal(await b.evaluate(`!!document.querySelector('[data-explorer] :is([data-threads-switch-browser], [data-review-badge])')`), false);
		await b.click(row("main.ts"));
		await b.wait(`${port}?.textContent.includes("value = 2")`);
		if (phone) await b.click("[data-explorer-back]");
		await b.wait(visible(row("NOTES")));
		await b.click(row("NOTES"));
		await b.wait(`${port}?.textContent.includes("untracked text")`);
		await b.click(tab("main.ts"));
		await b.wait(`${port}?.textContent.includes("value = 2")`);
		for (const scheme of ["light", "dark"]) {
			await b.colorScheme(scheme);
			await b.wait(visible(tab("main.ts") + '[aria-selected="true"]'));
			assert.ok(await b.evaluate(`document.querySelector('${panel}').scrollWidth <= document.querySelector('${panel}').clientWidth + 1`));
			const dir = process.env.REVIEW_SHOTS;
			if (dir) {
				await mkdir(dir, { recursive: true });
				await b.screenshot(join(dir, `explorer-${layout}-${scheme}.png`));
			}
		}
		await b.evaluate(`${port}.scrollTop = 300`);
		await b.wait(`${port}.scrollTop === 300`);
		await b.click("[data-explorer-close]");
		await b.wait(`!document.querySelector('${panel}')`);
		await writeFile(file, contents(3));
		await b.click(launch);
		await b.wait(`${port}?.textContent.includes("value = 3") && ${port}.scrollTop === 300`);
		assert.deepEqual(await b.evaluate(`Array.from(document.querySelectorAll('[data-explorer-tab]'), el => el.dataset.explorerTab)`), [file, join(folder, "NOTES")]);
		if (!phone) assert.equal((await b.box(divider)).x, width);
		assert.equal(await b.evaluate(`document.querySelectorAll('[data-explorer] [data-resource="file"]').length`), 1);
		await b.click('[data-explorer-dismiss$="/main.ts"]');
		await b.wait(`${port}?.textContent.includes("untracked text")`);
		if (phone) await b.click("[data-explorer-back]");
		await b.wait(visible(row("main.ts")));
		if (phone) {
			await b.click("[data-explorer-back]");
			await b.wait(`${port}?.textContent.includes("untracked text")`);
		}
		assert.deepEqual(b.errors, []);
	});
}
