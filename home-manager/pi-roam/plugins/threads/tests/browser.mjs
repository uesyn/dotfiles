import { execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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

const root = resolve(import.meta.dirname, "..");
// Two regular pages, then an oversized monochrome scan.
function example() {
	let pdf = "%PDF-1.4\n",
		offsets = [];
	function obj(v) {
		offsets.push(pdf.length);
		pdf += offsets.length + " 0 obj\n" + v + "\nendobj\n";
	}
	obj("<< /Type /Catalog /Pages 2 0 R >>");
	obj("<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 7 0 R] >>");
	for (let i = 0; i < 2; i++)
		obj(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
		);
	obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	const content = "1 0 0 rg 0 0 150 200 re f BT /F1 18 Tf 0 0 0 rg 15 50 Td (Test) Tj ET\n";
	obj(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
	obj(
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /XObject << /Scan 9 0 R >> >> /Contents 8 0 R >>",
	);
	const draw = "300 0 0 200 0 0 cm /Scan Do\n";
	obj(`<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
	const scan = deflateSync(Buffer.alloc((6000 * 6000) / 8)).toString("hex") + ">";
	obj(
		`<< /Type /XObject /Subtype /Image /Width 6000 /Height 6000 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${scan.length} >>\nstream\n${scan}\nendstream`,
	);
	pdf += `xref\n0 10\n0000000000 65535 f \n${offsets.map((x) => String(x).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
	return pdf;
}
test(
	"Page 2 selection stays private until Send, then reaches the agent as an image",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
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
		await ui.open(`/w/${pi}/${session}/-/~side/local.threads.changes`);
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

		const canvas = "[data-threads-media] canvas";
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
		const [draft] = await server.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session }, ctx),
			context,
		);
		assert.equal(draft.anchor.region.page, 2);
		assert.equal(draft.state, "draft");
		assert.deepEqual(draft.anchor.quote, [""]);
		assert.ok(draft.anchor.region.right > 4900 && draft.anchor.region.right < 5100);
		const thread = draft.comment;
		const client = await server.client(user, context);
		const crop = () => client.root(async (ctx) => (await ctx.get(Vcs, { session })).region({ thread }, ctx), context);
		await assert.rejects(crop());
		await b.click('[aria-label="Previous page"]');
		await b.wait(
			`document.querySelector('input[name=page]')?.value==='1' && document.querySelector('${canvas}')?.width>0`,
		);
		// An unfinished selection must survive opening All threads. No page, file or thread switch.
		await b.drag(canvas, rect.x + 10, rect.y + rect.height - 10);
		await b.type("[data-vcs-comment-text]", "unsaved");
		await b.wait(
			`document.querySelector('[aria-label="Next page"]').disabled && document.querySelector('input[name=page]').disabled`,
		);
		await b.wait(`document.querySelector('button[title="Save or cancel your comment before navigating."]')?.disabled`);
		await b.click("[data-threads-batch]");
		await b.evaluate(
			`[...document.querySelectorAll("button,[role=tab],[role=radio]")].find(el=>el.textContent.includes('All threads')).click()`,
		);
		await b.wait(`document.querySelector('[data-threads-locate]')?.disabled`);
		await b.evaluate(`document.querySelector('[data-threads-locate]').click(); history.back()`);
		await b.wait(`!document.querySelector('[data-threads-locate]')`);
		assert.equal(await b.evaluate(`document.querySelector('[data-vcs-comment-text]').value`), "unsaved");
		await b.click("[data-vcs-cancel]");
		await b.wait(`!document.querySelector('input[name=page]').disabled`);
		await b.click("[data-threads-batch]");
		const preview = "img[alt='Saved selection · p. 2']";
		await b.wait(`document.querySelector("${preview}")?.naturalWidth > 0`);
		const saved = await b.evaluate(`document.querySelector("${preview}").src.split(',')[1]`);
		await b.evaluate(
			`[...document.querySelectorAll("button,[role=tab],[role=radio]")].find(el=>el.textContent.includes('All threads')).click()`,
		);
		await b.wait(`document.querySelector('[data-threads-locate]')`);
		// The sheet's own editor must block navigation independently of the file editor.
		await b.click("[data-vcs-edit]");
		await b.type("[data-vcs-comment-text]", " UNFINISHED");
		await b.wait(`document.querySelector('[data-threads-locate]')?.disabled`);
		const draftsTab = `[...document.querySelectorAll("button,[role=tab],[role=radio]")].find(el=>el.textContent.startsWith('Drafts ('))`;
		await b.evaluate(`(${draftsTab}).click()`);
		await b.wait(`document.querySelector('[data-vcs-comment-text]')?.value==='Region test UNFINISHED'`);
		await b.click("[data-vcs-cancel]");
		await b.wait(`document.querySelector('[data-threads-locate]')?.disabled === false`);
		await b.evaluate(`(${draftsTab}).click()`);
		await b.wait(`!document.querySelector('[data-threads-locate]')`);
		await b.evaluate(
			`[...document.querySelectorAll("button,[role=tab],[role=radio]")].find(el=>el.textContent.includes('All threads')).click()`,
		);
		await b.click("[data-threads-locate]");
		await b.wait(`document.activeElement?.title==='Region test'`);
		await client.root(
			async (ctx) => (await ctx.get(Vcs, { session })).send({ ids: [thread], requestId: "send-region" }, ctx),
			context,
		);
		const { data } = await crop();
		assert.ok(data === saved);
		let picture;
		// Drive the tool call through a scripted model, not a live provider.
		const code = `image((await tools.local__threads__tools__region({thread:"${thread}"})).image);
 await tools.local__threads__tools__reply({comment:"${thread}",body:"Crop received"})`;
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
		await b.click('button[title$="example.pdf"]');
		await b.wait(`!!document.querySelector('[data-threads-tree] [aria-current=page][title$="example.pdf"]')`);
		await b.wait(`document.body.innerText.includes("example.png")`);
		await b.evaluate(
			`[...document.querySelectorAll("*")].find(e=>e.childElementCount===0 && e.textContent==="example.png").click()`,
		);
		await b.wait(`document.querySelector('[data-threads-media="image"] canvas')?.width>0`);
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

test("Expand context in both layouts without losing a draft", { skip: BROWSER_SKIP, timeout: 60000 }, async (t) => {
	const ui = await openPage({ plugins: [root, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	t.after(() => ui.close(context));
	const { browser: b, server } = ui;
	const folder = join(server.home, "repo");
	await mkdir(folder);
	const git = (...args) => execFileSync("git", args, { cwd: folder });
	git("init", "-q", "-b", "topic");
	const lines = Array.from({ length: 160 }, (_, i) => `line ${i + 1}\n`);
	const file = join(folder, "demo.txt");
	await writeFile(file, lines.join(""));
	git("add", "demo.txt");
	git("-c", "commit.gpgSign=false", "commit", "-qm", "base");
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
	await ui.open(`/w/${pi}/${h.session}/-/~side/local.threads.changes`);
	await b.wait(`document.body.innerText.includes('Changes')`);
	await b.evaluate(
		`[...document.querySelectorAll('*')].find(e=>!e.childElementCount && e.textContent==='Changes').click()`,
	);
	const line = (n) => `[data-vcs-line="new:${n}"]`;
	const shown = (selector) => `!!document.querySelector('${selector}')`;
	await b.wait(shown(line(37)));
	assert.equal(await b.evaluate(shown(line(36))), false);
	await b.click('[data-vcs-expand="up"]');
	await b.wait(shown(line(17)));
	assert.equal(await b.evaluate(shown(line(16))), false);
	await b.click(line(36));
	await b.type("[data-vcs-comment-text]", "context draft");
	await b.click('[data-vcs-layout="split"]');
	await b.wait(shown('[data-vcs-diff="split"]'));
	await b.click('[data-vcs-expand="down"]');
	await b.wait(shown(line(63)));
	assert.equal(await b.evaluate(shown(line(64))), false);
	assert.equal(await b.evaluate(`document.querySelector('[data-vcs-comment-text]').value`), "context draft");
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
	await b.wait(shown('[data-vcs-expand="up"]'));
	// Old-side comments are visible in Files without placing them on current line numbers.
	await b.click('[data-vcs-line="old:40"]');
	await b.type("[data-vcs-comment-text]", "Old line thread");
	await b.click("[data-vcs-comment-save]");
	await b.wait(
		`document.body.innerText.includes('Old line thread') && !document.querySelector('[data-vcs-comment-text]')`,
	);
	await b.evaluate(
		`[...document.querySelectorAll('*')].find(e=>!e.childElementCount && e.textContent==='Files').click()`,
	);
	await b.click("[data-threads-filter]");
	await b.click('[data-threads-tree] button[title$="/demo.txt"]');
	await b.wait(`document.body.innerText.includes('Old line thread')`);
	await b.click("[data-threads-open-changes]");
	await b.wait(`document.querySelector('[data-vcs-expand="up"]').getClientRects().length > 0`);
	lines[39] = "edited while reviewing\n";
	await writeFile(file, lines.join(""));
	await b.click('[data-vcs-expand="up"]');
	await b.wait(`document.body.innerText.includes('Diff changed')`);
	// Files stays mounted while hidden, so only inspect Changes' split diff.
	assert.equal(await b.evaluate(shown(`[data-vcs-diff="split"] ${line(36)}`)), false);
	assert.equal(await b.evaluate(shown(`[data-vcs-diff="split"] ${line(40)}`)), true);
});

test(
	"Files tree refresh, keyboard navigation, text drag and draft, scroll restoration",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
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
		await ui.open(`/w/${pi}/${session}/-/~side/local.threads.changes`);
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
		await Promise.all(
			Array.from({ length: 55 }, (_, i) => writeFile(join(nested, `${i < 32 ? "b" : "z"}${i}.txt`), "filler")),
		);
		await writeFile(join(nested, "sample.txt"), "one\ntwo\nthree\nfour\nfive\n");
		await b.click("[data-threads-refresh]");
		await b.wait(shown(row("updated.txt")) + " && " + shown(row("sample.txt")));
		await b.evaluate(`document.querySelector('${row("sample.txt")}').scrollIntoView({block:'center'})`);
		const top = () => b.evaluate(`document.querySelector('${tree}').scrollTop`);
		const before = await top();
		assert.ok(before > 0);
		await b.click(row("sample.txt"));
		const line = (n) => `[data-vcs-line="new:${n}"]`;
		await b.wait(shown(line(4)));
		const r = await b.box(line(4));
		await b.drag(line(2), r.x + r.width / 2, r.y + r.height / 2);
		await b.type("[data-vcs-comment-text]", "Tree draft test");
		assert.equal(await b.evaluate(`document.querySelector('button[title*="Save or cancel"]').disabled`), true);
		await b.click("[data-vcs-comment-save]");
		await b.wait(
			`document.body.innerText.includes('Tree draft test') && !document.querySelector('[data-vcs-comment-text]')`,
		);
		const [draft] = await server.host.root(
			async (ctx) => (await ctx.get(CommentsStore, {})).list({ session }, ctx),
			context,
		);
		assert.equal(draft.state, "draft");
		assert.equal(draft.anchor.line, 2);
		assert.equal(draft.anchor.endLine, 4);
		assert.deepEqual(draft.anchor.quote, ["two", "three", "four"]);
		await b.click('button[title$="sample.txt"]');
		await b.wait(shown(row("sample.txt") + "[aria-current=page]"));
		assert.equal(await top(), before);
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
		await b.click(row("sample.txt"));
		await b.wait(`document.body.innerText.includes('Tree draft test')`);
		await b.click('button[title$="sample.txt"]');
		await b.wait(shown(row("sample.txt")));
		assert.equal(await b.evaluate(shown(row("a.txt"))), false);
		await b.click(filter);
		await b.wait(shown(row("nested") + "[aria-expanded=false]"));
		await b.click(row("nested"));
		await b.wait(shown(row("a.txt")));
		await b.click(row("file-link"));
		await b.wait(shown('button[title$="/a.txt"]') + " && " + shown(line(1)));
	},
);

test(
	"Thread filter bypasses listing pages and prunes vanished branches on refresh",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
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
		await ui.open(`/w/${pi}/${session}/-/~side/local.threads.changes`);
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
