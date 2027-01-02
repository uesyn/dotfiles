import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx, HOME_SCREEN_PATH } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

test("Notifications offers the host's Home Screen steps only in an iOS browser tab", { skip: BROWSER_SKIP, timeout: 150000 }, async (t) => {
	const page = await openPage({ plugins: [join(import.meta.dirname, "..")], viewport: PHONE, as: owner }, ctx);
	t.after(() => page.close(ctx));
	const b = page.browser;
	await b.call("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone) Mobile Safari" });
	const link = `document.querySelector('a[href^="${HOME_SCREEN_PATH}?"]')`;
	for (const mode of ["browser", "standalone"]) {
		if (mode === "standalone") {
			// Chromium's media emulation does not implement installed app display modes.
			await b.call("Page.addScriptToEvaluateOnNewDocument", {
				source: `const media = window.matchMedia.bind(window);
					window.matchMedia = query => media(query === '(display-mode: standalone)' ? 'all' : query);`,
			});
		}
		await page.open("/?modal=pi.chrome.me/notifications");
		await b.wait(`document.body.innerText.includes('Web Push uses')`);
		assert.equal(await b.evaluate(`matchMedia('(display-mode: standalone)').matches`), mode === "standalone");
		for (const viewport of [PHONE, DESKTOP]) {
			await b.size(viewport);
			for (const scheme of ["light", "dark"]) {
				await b.colorScheme(scheme);
				assert.equal(await b.evaluate(`!!${link}?.checkVisibility()`), mode === "browser");
				assert.ok(await b.evaluate(`document.documentElement.scrollWidth <= innerWidth`));
			}
		}
	}
	assert.deepEqual(page.server.pageErrors, []);
});
