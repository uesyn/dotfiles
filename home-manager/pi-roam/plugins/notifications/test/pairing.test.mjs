import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { challenge, delay, pushWorkers } from "../pairing.ts";

const reg = { active: {} };
const message = (source, challenge) => Object.assign(new Event("message"), { source, data: { type: "pair", challenge } });

test("pairing accepts only the active worker, including a push before the HTTP response", async () => {
	const worker = new EventTarget();
	const start = async () => {
		worker.dispatchEvent(message({}, "wrong"));
		worker.dispatchEvent(message(reg.active, "right"));
	};
	assert.equal(await challenge(worker, reg, start, new AbortController().signal, Error()), "right");
	assert.equal(getEventListeners(worker, "message").length, 0);
});

test("closing the page cancels both the listener and the pending request", async () => {
	const worker = new EventTarget();
	const page = new AbortController();
	let request;
	const pending = challenge(worker, reg, (signal) => {
		request = signal;
		return delay(60000, signal);
	}, page.signal, Error());
	page.abort();
	await assert.rejects(pending, { name: "AbortError" });
	assert.equal(request.aborted, true);
	assert.equal(getEventListeners(worker, "message").length, 0);
});

test("a stalled HTTP request counts against the confirmation deadline", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const worker = new EventTarget();
	const pending = challenge(worker, reg, (signal) => delay(60000, signal), new AbortController().signal, Error("timeout"));
	t.mock.timers.tick(45000);
	await assert.rejects(pending, /timeout/);
	assert.equal(getEventListeners(worker, "message").length, 0);
});

const own = "/x/uesyn.notifications/push/";
const app = `/pwa${own}`;
const endpoint = "https://example.org/push";
const id = createHash("sha256").update(endpoint).digest("hex");
function browser() {
	const registrations = new Map();
	const workers = {
		async getRegistration(scope) { return registrations.get(scope) ?? registrations.get("/"); },
		async register(url, { scope }) {
			assert.equal(url, scope + "sw.js");
			const reg = {
				scope: "https://example.org" + scope,
				pushManager: { async getSubscription() { return reg.subscription; } },
				async unregister() { return registrations.delete(scope); },
			};
			registrations.set(scope, reg);
			return reg;
		},
	};
	async function subscribe(scope) {
		const reg = await workers.register(scope + "sw.js", { scope });
		reg.subscription = { endpoint, async unsubscribe() { delete reg.subscription; return true; } };
		return reg;
	}
	return { workers, subscribe, registrations };
}

test("the installed app pairs under /pwa before retiring the signed-in browser's old subscription", async () => {
	const { workers, subscribe, registrations } = browser();
	const old = await subscribe(own);
	const pwa = pushWorkers(workers, own, "/pwa/w/pi");
	assert.equal(await pwa.needsMigration(id), true);
	assert.equal(await pwa.needsMigration("other login"), false);
	await pwa.register();
	assert.ok(registrations.has(app));
	await assert.rejects(pwa.confirm(async () => { throw Error("lost reply"); }), /lost reply/);
	assert.ok(old.subscription);
	await pwa.confirm(async () => {
		assert.ok(old.subscription);
		return { previous: id };
	});
	assert.equal(old.subscription, undefined);
	assert.equal(registrations.has(own), false);
	assert.ok(registrations.has(app));
});

test("migration leaves the host worker and another account's subscription alone", async () => {
	const { workers, subscribe, registrations } = browser();
	const root = await subscribe("/");
	const pwa = pushWorkers(workers, own, "/pwa/");
	assert.equal(await pwa.needsMigration(id), false);
	await pwa.confirm(async () => ({ previous: id }));
	assert.ok(root.subscription && registrations.has("/"));
	const other = await subscribe(own);
	await pwa.confirm(async () => ({ previous: "different" }));
	assert.ok(other.subscription && registrations.has(own));
	const active = await subscribe(app);
	await pwa.remove(id);
	assert.equal(active.subscription, undefined);
	assert.ok(other.subscription);
});

test("browser pages keep their original scope and do not migrate it", async () => {
	const { workers, subscribe, registrations } = browser();
	const page = pushWorkers(workers, own, "/w/pi");
	await page.register();
	assert.ok(registrations.has(own));
	const old = await subscribe(own);
	assert.equal(await page.needsMigration(id), false);
	await page.confirm(async () => ({ previous: id }));
	assert.ok(old.subscription);
	await page.remove(id);
	assert.equal(old.subscription, undefined);
});
