import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { completionState, defaults, preferences, selected, transition, validSubject } from "../policy.ts";
import { send, subscription, publicAddress } from "../push.ts";
import { worker } from "../sw.ts";
import { runInNewContext } from "node:vm";

test("project selection never includes sessions without projects", () => {
	const id = randomUUID();
	assert.equal(selected(defaults, "complete"), false);
	const prefs = preferences({ all: false, projects: [id, id], failed: false, complete: true });
	assert.deepEqual(prefs.projects, [id]);
	assert.equal(selected(prefs, "complete", id), true);
	assert.equal(selected(prefs, "failed", id), false);
	assert.equal(selected(prefs, "complete", randomUUID()), false);
	assert.throws(() => preferences({ ...prefs, projects: ["*"] }));
	assert.throws(() => preferences({ ...prefs, all: 1 }));
});
const main = { id: 1 };
const answered = { kind: "answered", taskId: 7, first: 41, answer: 42, last: 42, reason: "answer" };
const text = { type: "text", text: "answer" };
const entry = (...content) => ({ id: 42, kind: "pi.assistant", model: [{ role: "assistant", timestamp: 100, content }] });

test("completion uses the run's answer even when the same commit starts another run", async () => {
	const history = [entry(text), { id: 43, kind: "pi.user" }];
	for (const entries of [history.slice(0, 1), history]) {
		const read = async (id) => entries.find((e) => e.id === id);
		assert.deepEqual(await transition(answered, main, read), { kind: "complete", id: "42", answeredAt: 100 });
	}
	const thinking = entry({ type: "thinking", thinking: "done" });
	assert.equal((await transition(answered, main, async () => thinking)).kind, "complete");
});

test("completion follows the session row, not main alone", () => {
	const event = { main: "1", answeredAt: 100 };
	const row = { ...event, run: "idle", busy: 0 };
	assert.equal(completionState(event, null), "wait");
	assert.equal(completionState(event, { ...row, answeredAt: 90 }), "wait");
	assert.equal(completionState(event, { ...row, busy: 2 }), "wait");
	assert.equal(completionState(event, row), "send");
	for (const change of [
		{ main: "2" },
		{ answeredAt: 110 },
		{ run: "busy", busy: 1 },
		{ run: "failed" },
		{ run: "stopped" },
	])
		assert.equal(completionState(event, { ...row, ...change }), "drop");
});

test("no completion for missing, empty, tool, terminated or cut answers", async () => {
	for (const answer of [undefined, entry(), entry({ type: "text", text: " " }), entry(text, { type: "toolCall" })])
		assert.equal(await transition(answered, main, async () => answer), undefined);
	assert.equal(await transition({ ...answered, reason: "terminate" }, main, assert.fail), undefined);
	assert.equal(await transition({ ...answered, cut: "aborted" }, main, assert.fail), undefined);
});

test("manual stop and reset are silent; failures are distinct even without new entries", async () => {
	const failed = { kind: "unanswered", taskId: 8, reason: "model_error", last: 42 };
	for (const reason of ["aborted", "reset"])
		assert.equal(await transition({ ...failed, reason }, main, assert.fail), undefined);
	assert.deepEqual(await transition(failed, main, assert.fail), { kind: "failed", id: "8" });
	assert.deepEqual(await transition({ ...failed, taskId: 9 }, main, assert.fail), { kind: "failed", id: "9" });
	for (const conversation of [undefined, { id: 2, owner: { taskId: 3, conversationId: 1 } }]) {
		assert.equal(await transition(answered, conversation, assert.fail), undefined);
		assert.equal(await transition(failed, conversation, assert.fail), undefined);
	}
});
test("a cancelled delivery never begins provider lookup or authorization", async () => {
	await assert.rejects(send(null, null, "", assert.fail, Date.now() + 60000, AbortSignal.abort()), { name: "AbortError" });
});
test("only known provider origins and exact subscription paths", () => {
	const keys = { auth: "a".repeat(22), p256dh: "b".repeat(87) };
	const id = randomUUID();
	const urls = [
		"fcm.googleapis.com/fcm/send",
		"jmt17.google.com/fcm/send",
		"fcm.googleapis.com/wp",
		"fcm.googleapis.com/preprod/wp",
		"web.push.apple.com",
		"updates.push.services.mozilla.com/wpush/v2",
	];
	for (const url of urls) {
		const endpoint = `https://${url}/${id}`;
		assert.equal(subscription({ keys, endpoint }).endpoint, endpoint);
	}
	for (const url of [
		"http://fcm.googleapis.com/wp",
		"https://fcm.googleapis.com:8443/wp",
		"https://fcm.googleapis.com/wp/..",
		"https://fcm.googleapis.com/v1",
		"https://fcm.googleapis.com.example.org/wp",
		"https://example.org@fcm.googleapis.com/wp",
		"https://fcm.googleapis.com/wp?",
	])
		assert.throws(() => subscription({ keys, endpoint: `${url}/${id}` }));
	for (const ip of ["127.0.0.1", "169.254.1.1", "192.168.1.1", "::1", "::ffff:10.0.0.1", "fe80::1", "fd00::1"])
		assert.equal(publicAddress(ip), false);
});
test("service worker renders fixed text and reuses Pi Roam windows", async () => {
	const handlers = {},
		notes = [],
		links = [];
	const navigator = { language: "en-US" };
	const windows = [];
	const origin = "https://example.org";
	runInNewContext(worker, {
		URL,
		self: {
			navigator,
			location: { origin },
			addEventListener: (k, h) => (handlers[k] = h),
			registration: { scope: origin + "/x/uesyn.notifications/push/", showNotification: (title, o) => notes.push(o) },
			clients: { matchAll: async () => windows, openWindow: (path) => links.push(path) },
		},
	});
	async function click(payload) {
		await handlers.push({ data: { json: () => payload }, waitUntil: (p) => p });
		let pending;
		handlers.notificationclick({
			notification: { close() {}, data: notes.at(-1).data },
			waitUntil: (p) => { pending = p; },
		});
		await pending;
	}
	const path = ["pi", "project", "session"];
	const update = { type: "update", path };
	await click({ type: "update", body: "private", url: "https://example.org" });
	navigator.language = "ja-JP";
	for (const type of ["update", "test", "pair"]) await click({ type, path, body: "private" });
	assert.deepEqual(notes.map((o) => o.body), [
		"An update is available.",
		"新しいお知らせがあります。",
		"テスト通知",
		"このデバイスで通知を受け取れるか確認しています。",
	]);
	const target = "/w/pi/project/session?app=pi.coding.app";
	await click({ type: "update", path: ["pi", "..", "session"] });
	assert.deepEqual(links, ["/", target, "/", "/", "/"]);

	const tab = (url) => ({ url, focus: () => links.push(url), navigate: (to) => links.push(to) });
	const recent = origin + "/w/pi/project/other";
	windows.push(tab(origin + "/settings"), tab("https://other.example/"), tab(recent), tab(origin + "/"));
	links.length = 0;
	await click(update);
	assert.deepEqual(links, [recent, target]);
	windows.push(tab(origin + target));
	links.length = 0;
	await click(update);
	assert.deepEqual(links, [origin + target]);
});

test("Android app notifications stay inside the app even when Chrome has the exact session open", async () => {
	const origin = "https://example.org";
	const links = [], windows = [];
	let click;
	runInNewContext(worker, {
		URL,
		self: {
			location: { origin },
			registration: { scope: origin + "/pwa/x/uesyn.notifications/push/" },
			addEventListener(name, handler) { if (name === "notificationclick") click = handler; },
			clients: { matchAll: async () => windows, openWindow: (path) => links.push(path) },
		},
	});
	const tab = (path) => ({ url: origin + path, focus: () => links.push(path), navigate: (to) => links.push(to) });
	const path = ["pi", "project", "session"];
	function open(data) {
		let pending;
		click({ notification: { close() {}, data }, waitUntil: (p) => { pending = p; } });
		return pending;
	}
	const target = "/pwa/w/pi/project/session?app=pi.coding.app";
	windows.push(tab("/w/pi/project/session"), tab("/"), tab("/pwa/x/other/"));
	await open(path);
	await open(null);
	await open(["pi", "..", "session"]);
	assert.deepEqual(links, [target, "/pwa/", "/pwa/"]);
	links.length = 0;
	windows.push(tab("/pwa/"));
	await open(path);
	windows.push(tab(target));
	await open(path);
	assert.deepEqual(links, ["/pwa/", target, target]);
});

test("VAPID subject is an explicit public contact or empty to disable", () => {
	for (const value of ["", "https://example.org/contact", "mailto:contact@example.org"])
		assert.equal(validSubject(value), true);
	for (const value of [
		null,
		3,
		"https://localhost",
		"https://192.168.1.1",
		"https://example.org?a=1",
		"https://example.org/#fragment",
		"https://a@example.org",
		"mailto:",
		"mailto:a@example.org?subject=X",
		"mailto:a@b.local",
		"http://example.org",
		"https://example.org/\n",
	])
		assert.equal(validSubject(value), false);
});
