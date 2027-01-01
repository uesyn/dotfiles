import { fixtureGit, subset } from "../../../tests/review.mjs";
import { example } from "../../../review-sdk/tests/pdf.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	owner,
	openPage,
	testHarness,
	TEST_MODEL_PROVIDER,
	DESKTOP,
	BROWSER_SKIP,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { CommentsStore } from "../store.ts";
import { Vcs } from "../contract.ts";

test(
	"Page 2 selection stays hidden from the agent until Send, then reaches the agent as an image",
	{ skip: BROWSER_SKIP, timeout: 100000 },
	async (t) => {
		const root = await subset(t, ["threads", "explorer", "viewers"]);
		const ui = await openPage(
			{
				plugins: [root, TEST_MODEL_PROVIDER],
				as: owner,
				viewport: DESKTOP,
				allowWarnings: "PDF.js runs its worker on the page",
			},
			context,
		);
		t.after(() => ui.close(context));
		const { browser: b, as: user, server } = ui;
		await writeFile(join(server.home, ".tree-hidden"), "hidden");
		await mkdir(join(server.home, "nested"));
		await writeFile(join(server.home, "nested", "example.pdf"), example());
		await writeFile(join(server.home, "example.png"), "");
		const { pi, machine } = await server.host.root(
			async (ctx) => ({
				machine: (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
				pi: await (await ctx.get(Things, {})).pi({}, ctx),
			}),
			context,
		);
		const h = await testHarness(server, { plugins: [root], location: { machine, folder: server.home } }, context);
		t.after(() => h.close(context));
		const { session } = h;
		await ui.open(`/w/${pi}/${session}/-/~side/uesyn.explorer.tree`);
		const nested = '[data-threads-tree] button[title$="/nested"]';
		await b.wait(`!!document.querySelector('${nested}')`);
		assert.equal(await b.evaluate(`document.body.innerText.includes("example.pdf")`), false);
		const hidden = `!!document.querySelector('[data-threads-tree] button[title$="/.tree-hidden"]')`;
		assert.equal(await b.evaluate(hidden), false);
		await b.click("[data-threads-hidden]");
		await b.wait(hidden);
		assert.equal(
			await b.evaluate(`document.querySelector('[data-threads-hidden]').getAttribute('aria-pressed')`),
			"true",
		);
		await b.reload();
		await b.wait(hidden);
		await b.click("[data-threads-hidden]");
		await b.wait(`!(${hidden}) && !!document.querySelector('${nested}')`);
		await b.click("[data-threads-switch-browser]");
		await b.wait(`!document.querySelector('[data-threads-tree]') && document.body.innerText.includes('example.png')`);
		await b.click("[data-threads-switch-browser]");
		await b.wait(`!!document.querySelector('${nested}')`);
		await b.click(nested);
		await b.wait(`document.body.innerText.includes("example.pdf")`);
		await b.click(nested);
		await b.wait(`!document.body.innerText.includes("example.pdf")`);
		await b.click(nested);
		await b.wait(`document.body.innerText.includes("example.pdf")`);
		await b.evaluate(
			`[...document.querySelectorAll("*")].find(e=>e.childElementCount===0 && e.textContent==="example.pdf").click()`,
		);

		const canvas = "[data-viewer-media] canvas";
		await b.click('[aria-label="Next page"]');
		await b.wait(
			`document.querySelector('input[name=page]')?.value==='2' && document.querySelector('${canvas}')?.width>0`,
		);
		assert.equal(
			await b.evaluate(
				`(()=>{const p=document.querySelector('input[name=page]');p.focus();p.value="3";p.blur();return p.value;})()`,
			),
			"2",
		);
		const rect = await b.box(canvas);
		await b.drag(canvas, rect.x + 10, rect.y + rect.height - 10);
		await b.wait(`document.body.innerText.includes('Include extracted text: Test')`);
		await b.type("[data-vcs-comment-text]", "Region test");
		// Observe the pending commit rather than relying on the time taken by the local store.
		await b.evaluate(`(() => {
			const form = document.querySelector('[data-vcs-comment-form]');
			const observer = new MutationObserver(() => {
				const editor = form.querySelector('[data-vcs-comment-text]');
				if (!editor?.disabled) return;
				observer.disconnect();
				const cancel = form.querySelector('[data-vcs-cancel]');
				window.lockedDuringSave = cancel.disabled && form.querySelector('input[type=checkbox]').disabled;
				cancel.click();
				editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			});
			observer.observe(form, {subtree:true, attributes:true, attributeFilter:['disabled']});
		})()`);
		await b.click("[data-vcs-comment-save]");
		await b.wait(
			`document.body.innerText.includes('Region test') && !document.querySelector('[data-vcs-comment-text]')`,
		);
		assert.equal(await b.evaluate("window.lockedDuringSave"), true);
		const [sent] = await server.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session, includeDrafts: true }, ctx),
			context,
		);
		assert.equal(sent.anchor.region.page, 2);
		assert.equal(sent.state, "open");
		assert.deepEqual(sent.anchor.quote, [""]);
		assert.ok(sent.anchor.region.right > 4900 && sent.anchor.region.right < 5100);
		const thread = sent.comment;
		const client = await server.client(user, context);
		const crop = () => client.root(async (ctx) => (await ctx.get(Vcs, { session })).region({ thread }, ctx), context);
		assert.ok((await crop()).data);
		await b.click('[aria-label="Previous page"]');
		await b.wait(
			`document.querySelector('input[name=page]')?.value==='1' && document.querySelector('${canvas}')?.width>0`,
		);
		await b.drag(canvas, rect.x + 10, rect.y + rect.height - 10);
		await b.type("[data-vcs-comment-text]", "unsaved");
		await b.wait(
			`document.querySelector('[aria-label="Next page"]').disabled && document.querySelector('input[name=page]').disabled`,
		);
		assert.equal(await b.evaluate(`document.querySelector('[data-vcs-comment-text]').value`), "unsaved");
		await b.click("[data-vcs-cancel]");
		await b.wait(`!document.querySelector('input[name=page]').disabled`);
		await b.click("[data-threads-list]");
		const preview = "img[alt='Saved selection · p. 2']";
		await b.wait(`document.querySelector("${preview}")?.naturalWidth > 0`);
		const saved = await b.evaluate(`document.querySelector("${preview}").src.split(',')[1]`);
		await b.evaluate(
			`[...document.querySelectorAll('[data-threads-inbox] button')].find(b=>b.textContent.includes('example.pdf')).click()`,
		);
		await b.wait(`document.activeElement?.title==='Region test'`);
		const { data } = await crop();
		assert.ok(data === saved);
		let picture;
		// Drive the tool call through a scripted model, not a live provider.
		const code = `image((await tools.uesyn__threads__tools__region({thread:"${thread}"})).image);
 await tools.uesyn__threads__tools__reply({comment:"${thread}",body:"Crop received"})`;
		h.respond([
			fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
			({ messages }) => {
				picture = messages.at(-1).content.find((x) => x.type === "image");
				return fauxAssistantMessage("done");
			},
		]);
		await h.ask("Inspect region", context);
		assert.equal(picture?.mimeType, "image/jpeg");
		assert.ok(picture.data === data);
		await b.wait(`document.body.innerText.includes("Crop received")`);
		await client.root(async (ctx) => (await ctx.get(Vcs, { session })).remove({ comment: thread }, ctx), context);
		await assert.rejects(crop());
		// Reopen the rendered page as an ordinary raster image, zoom and guard
		// against saving a crop after the source changed under the viewer.
		const png = await b.evaluate(`document.querySelector('${canvas}').toDataURL().split(',')[1]`);
		await b.click('[aria-label="Next page"]');
		await b.wait(`document.body.innerText.includes("Cannot render PDF page 3")`);
		assert.match(await b.evaluate("document.body.innerText"), /Image exceeded maximum allowed size/);
		assert.equal(await b.evaluate(`document.querySelector("${canvas}")===null`), true);
		const path = join(server.home, "example.png");
		await writeFile(path, Buffer.from(png, "base64"));
		await ui.open(`/w/${pi}/${session}/-/~side/uesyn.explorer.tree`);
		await b.wait(`document.body.innerText.includes("example.png")`);
		await b.evaluate(
			`[...document.querySelectorAll("*")].find(e=>e.childElementCount===0 && e.textContent==="example.png").click()`,
		);
		await b.wait(`document.querySelector('[data-viewer-media="image"] canvas')?.width>0`);
		await b.click('[aria-label="Zoom in"]');
		const zoomed = await b.box(canvas);
		assert.ok(zoomed.width > rect.width);
		await b.drag(canvas, zoomed.x + 5, zoomed.y + 5);
		await b.type("[data-vcs-comment-text]", "Changed file");
		await writeFile(path, Buffer.alloc(Buffer.from(png, "base64").length)); // Same size, different contents.
		await b.click("[data-vcs-comment-save]");
		await b.wait(`document.body.innerText.includes("File changed.")`);
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(h.errors, []);
	},
);

test("Expand context across layouts, preserve typed text and reject changed diffs", { skip: BROWSER_SKIP, timeout: 100000 }, async (t) => {
	const root = await subset(t, ["threads", "changes", "viewers"]);
	const ui = await openPage({ plugins: [root, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	t.after(() => ui.close(context));
	const { browser: b, server } = ui;
	const folder = join(server.home, "repo");
	await mkdir(folder);
	const git = fixtureGit(folder);
	git("init", "-q", "-b", "topic");
	const lines = Array.from({ length: 160 }, (_, i) => `line ${i + 1}\n`);
	const file = join(folder, "demo.txt");
	await writeFile(file, lines.join(""));
	git("add", "demo.txt");
	git("commit", "-qm", "base");
	lines[39] = lines[119] = "changed\n";
	await writeFile(file, lines.join(""));
	const { pi, machine } = await server.host.root(
		async (ctx) => ({
			machine: (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
			pi: await (await ctx.get(Things, {})).pi({}, ctx),
		}),
		context,
	);
	const h = await testHarness(server, { plugins: [root], location: { machine, folder } }, context);
	t.after(() => h.close(context));
	await ui.open(`/w/${pi}/${h.session}/-/~side/uesyn.changes.navigator`);
	await b.click('[data-review-file="demo.txt"]');
	const line = (n) => `[data-vcs-line="new:${n}"]`;
	const shown = (selector) => `!!document.querySelector('${selector}')`;
	await b.wait(shown(line(37)));
	assert.equal(await b.evaluate(shown(line(36))), false);
	await b.click('[data-vcs-expand="up"]');
	await b.wait(shown(line(17)));
	assert.equal(await b.evaluate(shown(line(16))), false);
	await b.click(line(36));
	await b.type("[data-vcs-comment-text]", "context question");
	await b.evaluate(
		`[...document.querySelectorAll('[data-resource="diff"] button')].find(el=>el.textContent.includes('Split')).click()`,
	);
	await b.wait(shown('[data-vcs-diff="split"]'));
	await b.click('[data-vcs-expand="down"]');
	await b.wait(shown(line(63)));
	assert.equal(await b.evaluate(shown(line(64))), false);
	assert.equal(await b.evaluate(`document.querySelector('[data-vcs-comment-text]').value`), "context question");
	await b.click("[data-vcs-cancel]");
	await b.click('[data-vcs-expand="up"]');
	await b.wait(shown(line(97)));
	assert.equal(await b.evaluate(shown(line(96))), false);
	await b.click('[aria-label="Show all 33 hidden lines"]');
	await b.wait(shown(line(96)));
	await b.click('[data-vcs-whole="off"]');
	await b.wait(shown(line(1)));
	assert.equal(await b.evaluate(shown("[data-vcs-expand]")), false);
	await b.click('[data-vcs-whole="on"]');
	await b.wait(shown("[data-vcs-expand]"));
	assert.equal(await b.evaluate(shown(line(96))), true);

	// Start with a fresh preview: the first expansion fetches the full patch.
	await b.reload();
	await b.wait(shown(line(40)));
	assert.equal(await b.evaluate(shown(line(36))), false);
	lines[39] = "edited while reviewing\n";
	await writeFile(file, lines.join(""));
	await b.click('[data-vcs-expand="up"]');
	await b.wait(`document.body.innerText.includes('Diff changed. Reload before expanding.')`);
	assert.equal(await b.evaluate(shown(line(36))), false);
	assert.equal(await b.evaluate(shown(line(40))), true);
	assert.equal(await b.evaluate(`document.body.innerText.includes('edited while reviewing')`), false);
});

test(
	"Explorer tree refresh, keyboard navigation, text drag and immediate delivery",
	{ skip: BROWSER_SKIP, timeout: 100000 },
	async (t) => {
		const root = await subset(t, ["threads", "explorer"]);
		const ui = await openPage({ plugins: [root, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
		t.after(() => ui.close(context));
		const { browser: b, server } = ui;
		const folder = join(server.home, "project");
		const nested = join(folder, "nested");
		await mkdir(nested, { recursive: true });
		await writeFile(join(nested, "a.txt"), "first");
		await symlink("missing.txt", join(folder, "broken-link"));
		await symlink("nested/a.txt", join(folder, "file-link"));
		const { pi, machine } = await server.host.root(
			async (ctx) => ({
				machine: (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
				pi: await (await ctx.get(Things, {})).pi({}, ctx),
			}),
			context,
		);
		const h = await testHarness(server, { plugins: [root], location: { machine, folder } }, context);
		t.after(() => h.close(context));
		const { session } = h;
		await ui.open(`/w/${pi}/${session}/-/~side/uesyn.explorer.tree`);
		const tree = "[data-threads-tree]";
		const row = (name) => `${tree} [role=treeitem][title$="/${name}"]`;
		const shown = (selector) => `!!document.querySelector('${selector}')`;
		const key = async (key) => {
			for (const type of ["keyDown", "keyUp"]) await b.call("Input.dispatchKeyEvent", { type, key, code: key });
		};
		await b.wait(shown(row("nested")));
		const filter = "[data-threads-filter]";
		await b.click(filter);
		await b.wait(`document.body.innerText.includes('No visible files with threads')`);
		assert.equal(await b.evaluate(shown(row("nested"))), false);
		await b.click(filter);
		await b.click(row("broken-link"));
		await b.wait(shown("[data-threads-link-error]"));
		await b.evaluate(`document.querySelector('${row("nested")}').focus()`);
		await key("ArrowRight");
		await b.wait(shown(row("a.txt")));
		assert.equal(await b.evaluate(shown("[data-threads-link-error]")), false);
		await key("ArrowDown");
		await b.wait(`document.activeElement.matches('${row("a.txt")}')`);
		await key("ArrowLeft");
		await b.wait(`document.activeElement.matches('${row("nested")}')`);
		// Changes made outside the Files API need an explicit refresh of both levels.
		await writeFile(join(folder, "updated.txt"), "root");
		await writeFile(join(nested, "sample.txt"), "one\ntwo\nthree\nfour\nfive\n");
		await b.click("[data-threads-refresh]");
		await b.wait(shown(row("updated.txt")) + " && " + shown(row("sample.txt")));
		await b.click(row("sample.txt"));
		// Without Viewers, Explorer opens the standard Files pane. The Inbox
		// commands must bind the current session even before it has been opened.
		await b.click("[data-files-viewers]");
		await b.click('[data-files-viewer="uesyn.threads.source"]');
		const line = (n) => `[data-vcs-line="new:${n}"]`;
		await b.wait(shown(line(4)));
		const r = await b.box(line(4));
		await b.drag(line(2), r.x + r.width / 2, r.y + r.height / 2);
		await b.wait(`document.body.innerText.includes("Send shares your comment")`);
		await b.type("[data-vcs-comment-text]", "Tree send test");
		assert.equal(await b.evaluate(`document.querySelector('[data-vcs-comment-save]').textContent.trim()`), "Send");
		await b.evaluate(`document.querySelector('[data-vcs-comment-text]').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',ctrlKey:true,bubbles:true}))`);
		await b.wait(
			`document.body.innerText.includes('Tree send test') && !document.querySelector('[data-vcs-comment-text]')`,
		);
		const [sent] = await server.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session, includeDrafts: true }, ctx),
			context,
		);
		assert.equal(sent.state, "open");
		assert.equal(sent.anchor.line, 2);
		assert.equal(sent.anchor.endLine, 4);
		assert.deepEqual(sent.anchor.quote, ["two", "three", "four"]);
		// Simulate a v3 reply left unsent. Rendering it must not post it.
		const { comment } = await server.host.root(async ctx => (await ctx.get(CommentsStore, {})).add({
			session, parent: sent.comment, author: sent.author, authorName: sent.authorName,
			body: "Check this reply", state: "draft",
		}, ctx), context);
		const retry = `[data-threads-retry="${comment}"]`;
		await b.wait(shown(retry));
		assert.equal(await b.evaluate(`document.body.innerText.includes('Delivery not confirmed')`), true);
		await b.click(retry);
		await b.wait(`!(${shown(retry)}) && document.body.innerText.includes('Check this reply')`);
		const rows = await server.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session, includeDrafts: false }, ctx),
			context,
		);
		assert.deepEqual(rows.map(r => r.comment), [sent.comment, comment]);
		await ui.open(`/w/${pi}/${session}/-/~side/uesyn.explorer.tree`);
		await b.wait(shown(row("nested")));
		await b.click(row("nested"));
		await b.wait(shown(row("a.txt")));
		// Native buttons must not add a border to every row or push refresh onto a second line.
		assert.equal(await b.evaluate(`getComputedStyle(document.querySelector('${row("a.txt")}')).borderTopWidth`), "0px");
		const browse = await b.box("[data-threads-switch-browser]");
		const refresh = await b.box("[data-threads-refresh]");
		assert.equal(browse.y, refresh.y);
		await b.click(row("nested"));
		await b.wait(`!(${shown(row("sample.txt"))})`);
		await b.evaluate(`document.querySelector('${filter}').focus()`);
		await b.enter();
		await b.wait(shown(row("sample.txt")));
		assert.equal(await b.evaluate(`document.activeElement.matches('${filter}')`), true);
		assert.equal(await b.evaluate(`document.querySelector('${filter}').getAttribute('aria-pressed')`), "true");
		assert.equal(await b.evaluate(`document.querySelectorAll('${tree} [role=treeitem]').length`), 2);
		assert.equal(await b.evaluate(shown(row("nested"))), true);
		assert.equal(await b.evaluate(shown(row("a.txt"))), false);
		await b.click(filter);
		await b.wait(shown(row("nested") + "[aria-expanded=false]"));
		await b.click(row("nested"));
		await b.wait(shown(row("a.txt")));
		await b.click(row("file-link"));
		await b.wait(`document.querySelector('[data-files-shown]')?.innerText.includes('first')`);
	},
);

test(
	"Thread filter bypasses listing pages and prunes vanished branches on refresh",
	{ skip: BROWSER_SKIP, timeout: 100000 },
	async (t) => {
		const root = await subset(t, ["threads", "explorer"]);
		const ui = await openPage({ plugins: [root, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
		t.after(() => ui.close(context));
		const { browser: b, server } = ui;
		const folder = join(server.home, "tree");
		const nested = join(folder, "nested");
		await mkdir(nested, { recursive: true });
		await Promise.all(Array.from({ length: 205 }, (_, i) => writeFile(join(folder, `a${i}.txt`), "")));
		const { pi, machine } = await server.host.root(
			async (ctx) => ({
				machine: (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
				pi: await (await ctx.get(Things, {})).pi({}, ctx),
			}),
			context,
		);
		const h = await testHarness(server, { plugins: [root], location: { machine, folder } }, context);
		t.after(() => h.close(context));
		const { session } = h;
		const client = await server.client(ui.as, context);
		for (const [dir, path] of [
			[folder, "zz.txt"],
			[nested, "first.txt"],
			[nested, "first.txt"],
			[nested, "second.txt"],
		]) {
			await writeFile(join(dir, path), "test");
			await client.root(
				async (ctx) =>
					(await ctx.get(Vcs, { session })).source(
						{
							machine,
							root: dir,
							anchor: { path, side: "new", line: 1, endLine: 1, quote: ["test"] },
							body: "Check this",
						},
						ctx,
					),
				context,
			);
		}
		await ui.open(`/w/${pi}/${session}/-/~side/uesyn.explorer.tree`);
		await b.click("[data-threads-filter]");
		const has = (name, count) =>
			`!!document.querySelector('[data-threads-tree] [title$="/${name}"] [data-threads-count="${count}"]')`;
		await b.wait(has("zz.txt", 1));
		assert.equal(await b.evaluate(has("nested", 3)), true);
		assert.equal(await b.evaluate(has("first.txt", 2)), true);
		await unlink(join(nested, "first.txt"));
		await unlink(join(nested, "second.txt"));
		await b.click("[data-threads-refresh]");
		await b.wait(`(${has("zz.txt", 1)}) && !document.querySelector('[data-threads-tree] [title$="/nested"]')`);
	},
);
