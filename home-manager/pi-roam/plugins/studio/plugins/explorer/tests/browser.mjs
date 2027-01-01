import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, openPage, owner, TEST_MODEL_PROVIDER, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fixtureGit, subset } from "../../../tests/review.mjs";

test("Explorer stays in the working tree without a folder picker or Git metadata", { skip: BROWSER_SKIP }, async (t) => {
	const root = await subset(t, ["explorer", "changes", "viewers"]);
	const ui = await openPage({ plugins: [root, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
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
	await writeFile(file, "export const value = 2;");
	const { pi, machine } = await server.host.root(async (context) => ({
		machine: (await context.get(OneThing, { kind: ThisDevice.name })).thing.value,
		pi: await (await context.get(Things, {})).pi({}, context),
	}), ctx);
	const h = await testHarness(server, { plugins: [], location: { machine, folder } }, ctx);
	t.after(() => h.close(ctx));
	await ui.open(`/w/${pi}/${h.session}/-/~side/uesyn.explorer.tree`);
	const row = (file) => `[data-explorer] [role=treeitem][title$="/${file}"]`;
	const visible = (selector) => `!!document.querySelector('${selector}')?.checkVisibility()`;
	await b.wait(visible(row("src")));
	await b.click(row("directory-link"));
	await b.wait(visible("[data-threads-link-error]"));
	await b.click(row("src"));
	await b.wait(visible(row("main.ts")));
	for (const selector of ["[data-threads-hidden]", "[data-threads-refresh]"]) {
		assert.equal(await b.evaluate(visible(`[data-explorer] ${selector}`)), true);
	}
	assert.equal(await b.evaluate(`document.querySelector('[data-explorer]').innerText.includes('${name}')`), false);
	assert.equal(await b.evaluate(`!!document.querySelector('[data-explorer] :is([data-threads-switch-browser], [data-review-badge])')`), false);
	assert.deepEqual(b.errors, []);
});
