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
		`composer and pane ${viewport.width}`,
		{ skip: BROWSER_SKIP, timeout: 90000 },
		async () => {
			const copy = await mkdtemp(join(tmpdir(), "btw-web-"));
			try {
				await cp(join(import.meta.dirname, ".."), copy, {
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
					const launch = 'button[title="Ask a side question"]';
					if (viewport.phone) {
						const target = await b.box(launch);
						assert.ok(
							target.width >= 48 && target.height >= 48,
							JSON.stringify(target),
						);
						assert.ok(
							target.x >= 0 && target.x + target.width <= viewport.width,
						);
						assert.equal((await b.box(`${launch} svg`)).width, 24);
					}
					await b.click(launch);
					await b.wait(
						'!!document.querySelector("[data-btw] [data-btw-thread]:not([hidden]) [data-btw-input]")',
					);
					await b.type(
						"[data-btw] [data-btw-thread]:not([hidden]) [data-btw-input]",
						"question",
					);
					if (viewport.phone)
						await b.click('[data-btw] button[aria-label="Send"]');
					else await b.enter();
					await b.wait(
						'document.querySelector("[data-btw]")?.innerText.includes("side reply")',
					);
					await b.wait(
						'!!document.querySelector("[data-btw] [aria-label=\'Copy answer\']")',
					);
					const fonts = await b.evaluate<string[][]>(`(() => {
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 const nodes=new Map();while(walker.nextNode())nodes.set(walker.currentNode.nodeValue,walker.currentNode.parentElement);
 return [nodes.get('main reply'),nodes.get('side reply'),nodes.get('hello'),nodes.get('question'),document.querySelector('[data-message]'),document.querySelector('[data-btw-input]')].map(el=>{const s=getComputedStyle(el);return [s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight,s.letterSpacing]})
 })()`);
					assert.deepEqual(fonts[1], fonts[0], "answer typography");
					assert.deepEqual(fonts[3], fonts[2], "question typography");
					assert.deepEqual(fonts[5], fonts[4], "composer typography");
					for (const scheme of ["dark", "light"] as const) {
						await b.colorScheme(scheme);
						await b.wait(
							`document.querySelector('[data-btw] [aria-label="Delete question"]')?.checkVisibility() && document.documentElement.scrollWidth<=innerWidth`,
						);
					}
					if (process.env.BTW_SHOT)
						await b.screenshot(`${process.env.BTW_SHOT}-${viewport.width}.png`);
					if (viewport.phone) {
						const active = "[data-btw-thread]:not([hidden])";
						await b.type(active + " [data-btw-input]", "more");
						await b.click(active + ' button[aria-label="Send"]');
						await b.wait(
							'document.querySelector("[data-btw]")?.innerText.includes("end of answer")',
						);
						await b.click('[data-btw] button[aria-label="New question"]');
						await b.wait('!!document.querySelector("[data-btw-history]")');
						assert.ok(
							await b.evaluate(
								`document.querySelector('[data-btw]').scrollWidth <= innerWidth`,
							),
						);
						await b.click("[data-btw-history]");
						await b.wait(`!!document.querySelector('[data-btw-option="0"]')`);
						await b.click('[data-btw-option="0"]');
						await b.wait(
							`document.querySelector('${active}').innerText.includes('end of answer')`,
						);
						await b.evaluate(
							`document.querySelector('${active} [data-btw-log]').scrollTop=0`,
						);
						await b.click(active + ' button[aria-label="Latest answer"]');
						await b.wait(
							`document.querySelector('${active} [data-btw-log]').scrollTop>0`,
						);
						if (process.env.BTW_SHOT)
							await b.screenshot(process.env.BTW_SHOT + "-keyboard.png");
					}
					await b.click('[data-btw] button[aria-label="New question"]');
					await b.click('[data-btw] button[aria-label="New question"]');
					await b.wait(
						`document.querySelectorAll('[data-btw-thread]').length===2`,
					);
					assert.equal(
						await b.evaluate(`document.querySelectorAll('[data-btw] [data-selectable]').length`),
						1,
					);
					assert.equal(
						await b.evaluate(
							`getComputedStyle(document.querySelector('[data-btw-thread]:not([hidden]) [data-selectable]')).userSelect`,
						),
						"text",
					);
					await b.click('[data-btw] [aria-label="Discard draft"]');
					await b.wait(
						`document.querySelectorAll('[data-btw-thread]').length===1`,
					);
					await b.click('[data-btw] button[aria-label="New question"]');
					await b.type(
						"[data-btw-thread]:not([hidden]) [data-btw-input]",
						"draft only",
					);
					await b.click('[data-btw] [aria-label="Discard draft"]');
					await b.wait(`!!document.querySelector('[data-things-confirm-go]')`);
					await b.click("[data-things-confirm-go]");
					await b.wait(
						`document.querySelectorAll('[data-btw-thread]').length===1`,
					);
					// A fresh page must restore persisted messages, not the previous component's state.
					await page.open("/at/w/" + workspace);
					await b.wait(`!!document.querySelector('${launch}')`);
					await b.click(launch);
					await b.wait(
						`document.querySelector('[data-btw]')?.innerText.includes('side reply')`,
					);
					await b.click('[data-btw] [aria-label="Delete question"]');
					await b.wait(`!!document.querySelector('[data-things-confirm-go]')`);
					await b.click("[data-things-confirm-cancel]");
					await b.wait(`!document.querySelector('[data-things-confirm-go]')`);
					await b.click('[data-btw] [aria-label="Delete question"]');
					await b.wait(`!!document.querySelector('[data-things-confirm-go]')`);
					await b.click("[data-things-confirm-go]");
					await b.wait(
						`!document.querySelector('[data-things-confirm-go]') && !!document.querySelector('[data-btw-input]') && !document.querySelector('[data-btw-history]')`,
					);
					assert.equal(
						await b.evaluate(
							`document.querySelector('[data-btw]').innerText.includes('side reply')`,
						),
						false,
					);
					assert.deepEqual(page.server.pageErrors, []);
				} finally {
					await page.close(ctx);
				}
			} finally {
				await rm(copy, { force: true, recursive: true });
			}
		},
	);
