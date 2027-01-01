import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner, PHONE, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { ContainerMachine } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
it(
	"opens the Container settings page in Chromium",
	{ skip: BROWSER_SKIP || !process.env.TEST_CONTAINER, timeout: 45000 },
	async () => {
		const copy = await mkdtemp(join(tmpdir(), "container-browser-"));
		await cp(ROOT, copy, { recursive: true, filter: (path) => !["node_modules", ".git"].includes(basename(path)) });
		let page: Awaited<ReturnType<typeof openPage>> | undefined;
		try {
			page = await openPage({ plugins: [copy], as: owner, viewport: DESKTOP }, context);
			const things = await thingsStore(page.server.host, context);
			const principal = await owner(page.server, context);
			const { list } = await import("../runtime.ts");
			const row = (await list("docker")).find((r) => r.id === process.env.TEST_CONTAINER);
			assert.ok(row);
			const machine = await things.make(
				{
					kind: ContainerMachine.name,
					name: "Browser test Container",
					workspace: things.pi,
					input: { runtime: "docker", id: row.id, created: row.created, user: "", cwd: "/tmp" },
					by: { kind: "person", person: principal.person },
				},
				context,
			);
			await page.open(`/at/w/${things.pi}/t/${machine}/settings`);
			const waitFor = (expression: string) => page!.browser.wait(expression);
			await waitFor('document.body.innerText.includes("Test connection")');
			const clickText = async (label: string) => {
				const found = await page!.browser.evaluate<boolean>(
					`(() => {const e = [...document.querySelectorAll('button')].find(x=>x.textContent.trim() === ${JSON.stringify(label)}); if (!e || e.disabled) return false; e.click(); return true})()`,
				);
				assert.equal(found, true, `enabled button not found: ${label}`);
			};
			for (const viewport of [DESKTOP, PHONE]) {
				await page.browser.size(viewport);
				for (const value of ["light", "dark"]) {
					await page.browser.call("Emulation.setEmulatedMedia", {
						features: [{ name: "prefers-color-scheme", value }],
					});
					await waitFor(`(() => {
						const form = document.querySelector('fieldset[aria-label="Container machine"]');
						return form && form.querySelectorAll('input').length === 2 && form.scrollWidth <= form.clientWidth + 1;
					})()`);
				}
			}
			await clickText("Test connection");
			await waitFor('document.body.innerText.includes("Connected · /tmp")');
			await clickText("Save and reconnect");
			assert.deepEqual(page.browser.errors, []);
		} finally {
			await page?.close(context);
			await rm(copy, { recursive: true, force: true });
		}
	},
);
