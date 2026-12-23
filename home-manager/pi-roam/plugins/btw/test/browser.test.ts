import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	openPage,
	owner,
	DESKTOP,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

for (const viewport of [PHONE, { ...PHONE, width: 320, height: 568 }, DESKTOP])
	test(
		`composer and dialog ${viewport.width}`,
		{ skip: BROWSER_SKIP, timeout: 30000 },
		async () => {
			const copy = await mkdtemp(join(tmpdir(), "btw-web-"));
			try {
				await cp(process.cwd(), copy, {
					recursive: true,
					filter: (path) => !["node_modules", ".git"].includes(basename(path)),
				});
				const page = await openPage(
					{
						plugins: [copy, TEST_MODEL_PROVIDER],
						viewport,
						colorScheme: viewport.width === 390 ? "dark" : "light",
						as: owner,
					},
					ctx,
				);
				try {
					const db = await thingsStore(page.server.host, ctx);
					const provider = await testModelProvider(
						page.server,
						{
							workspace: db.pi,
							by: page.as,
							script: [
								"main reply",
								"side reply",
								"Long answer\n\n".repeat(30) + "end of answer",
							],
						},
						ctx,
					);
					const workspace = await db.makeWorkspace(
						{
							kind: SessionWorkspace.name,
							workspace: db.pi,
							name: "Demo",
							input: {
								model: { provider, model: "faux-1", thinking: "off" },
								location: null,
							},
							by: { kind: "person", person: page.as.person },
						},
						ctx,
					);
					await page.open("/at/w/" + workspace);
					const b = page.browser;
					await b.wait('!!document.querySelector("[data-message]")');
					await b.type("[data-message]", "hello");
					if (viewport.phone) await b.click("[data-composer-send]");
					else await b.enter();
					await b.wait('document.body.innerText.includes("main reply")');
					await b.type("[data-message]", "/btw ");
					await b.wait(
						'!!document.querySelector("[data-btw][data-open] [data-btw-thread]:not([hidden]) [data-btw-input]")',
					);
					await b.type(
						"[data-btw][data-open] [data-btw-thread]:not([hidden]) [data-btw-input]",
						"question",
					);
					if (viewport.phone)
						await b.click('[data-btw] button[aria-label="送信"]');
					else await b.enter();
					await b.wait(
						'document.querySelector("[data-btw][data-open]")?.innerText.includes("side reply")',
					);
					await b.wait(
						'!!document.querySelector("[data-btw] [aria-label=回答をコピー]")',
					);
					const fonts = await b.evaluate<string[][]>(`(() => {
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 const nodes=new Map();while(walker.nextNode())nodes.set(walker.currentNode.nodeValue,walker.currentNode.parentElement);
 return [nodes.get('main reply'),nodes.get('side reply'),nodes.get('hello'),nodes.get('question'),document.querySelector('[data-message]'),document.querySelector('[data-btw-input]')].map(el=>{const s=getComputedStyle(el);return [s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight,s.letterSpacing]})
 })()`);
					assert.deepEqual(fonts[1], fonts[0], "answer typography");
					assert.deepEqual(fonts[3], fonts[2], "question typography");
					assert.deepEqual(fonts[5], fonts[4], "composer typography");
					if (process.env.BTW_SHOT)
						await b.screenshot(`${process.env.BTW_SHOT}-${viewport.width}.png`);
					await b.escape();
					await b.wait('!document.querySelector("[data-btw][data-open]")');
					await b.click('button[title="ちょっと質問 (/btw)"]');
					await b.wait(
						'document.querySelector("[data-btw][data-open]")?.innerText.includes("side reply")',
					);
					if (viewport.phone) {
						const active = "[data-btw-thread]:not([hidden])";
						await b.type(active + " [data-btw-input]", "more");
						await b.click(active + ' button[aria-label="送信"]');
						await b.wait(
							'document.querySelector("[data-btw][data-open]")?.innerText.includes("end of answer")',
						);
						await b.click('[data-btw] button[aria-label="新しい質問"]');
						await b.wait('!!document.querySelector("[data-btw] select")');
						// Simulate a shorter visible area with an unchanged layout viewport.
						await b.evaluate(
							`(()=>{const v=window.visualViewport;Object.defineProperty(v,'height',{configurable:true,value:365});v.dispatchEvent(new Event('resize'));})()`,
						);
						await b.wait(
							`document.querySelector('${active} button[aria-label="送信"]').getBoundingClientRect().bottom <= 365`,
						);
						assert.ok(
							await b.evaluate(
								`document.querySelector('[data-btw]').scrollWidth <= innerWidth`,
							),
						);
						await b.evaluate(
							`(()=>{const s=document.querySelector('[data-btw] select');s.selectedIndex=0;s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
						);
						await b.wait(
							`document.querySelector('${active}').innerText.includes('end of answer')`,
						);
						await b.evaluate(
							`document.querySelector('${active} [data-btw-log]').scrollTop=0`,
						);
						await b.click(active + ' button[aria-label="最新の回答"]');
						await b.wait(
							`document.querySelector('${active} [data-btw-log]').scrollTop>0`,
						);
						if (process.env.BTW_SHOT)
							await b.screenshot(process.env.BTW_SHOT + "-keyboard.png");
						await b.click('[data-btw] button[aria-label="閉じる"]');
						await b.wait('!document.querySelector("[data-btw][data-open]")');
					}
				} finally {
					await page.close(ctx);
				}
			} finally {
				await rm(copy, { force: true, recursive: true });
			}
		},
	);
