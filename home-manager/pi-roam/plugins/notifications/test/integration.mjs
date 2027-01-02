import {
	testServer,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	callAnswer,
} from "@earendil-works/pi-roam/v1/testing";
import { BACKGROUND_CONTEXT as ctx, withTicks, uuidv7, callerKeyOf, Workspace } from "@earendil-works/pi-roam/v1";
import { Things, makeWorkspace, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace, AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, rm, readFile, writeFile, cp } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

async function eventually(label, probe) {
	const deadline = Date.now() + 15000;
	do {
		const value = await probe();
		if (value) return value;
		await wait(50);
	} while (Date.now() < deadline);
	assert.fail(`Timed out: ${label}`);
}

async function create(s, u) {
	return s.host.root(async (c) => {
		const t = await c.get(Things, {}),
			pi = await t.pi({}, c),
			by = { kind: "person", person: u.person };
		const model = async (name, script) => ({
			provider: await testModelProvider(s, { workspace: pi, by: u, name, script }, ctx),
			model: "faux-1",
			thinking: "off",
		});
		const plain = await model("Plain", ["child answer"]);
		const slow = await model("Slow", [
			callAnswer("codemode", { code: `return await tools.bash({command: "sleep 1"})` }),
			"delayed child answer",
		]);
		const background = { name: "background", task: "Answer", model: slow, wait: false };
		const task = { name: "helper", task: "Answer", model: plain, wait: true };
		const spawn = await model("Spawn", [
			callAnswer("codemode", {
				code: `return await tools.pi__subagents__tools__spawn(${JSON.stringify(task)})`,
			}),
			"main answer",
			callAnswer("codemode", {
				code: `return await tools.pi__subagents__tools__spawn(${JSON.stringify(background)})`,
			}),
			"waiting for child",
			"finished after child",
		]);
		// Malformed tool JSON makes the actual faux provider throw during streamSimple.
		const broken = await model("Broken", [callAnswer("broken", {}).slice(0, -1)]);
		const { workspace: project } = await makeWorkspace(
			t,
			Project,
			{ workspace: pi, name: "Project", input: { folder: s.home }, by },
			c,
		);
		const { workspace: session } = await makeWorkspace(
			t,
			SessionWorkspace,
			{
				workspace: project,
				name: "Session",
				input: { model: spawn, location: null },
				by,
			},
			c,
		);
		return { pi, session, project, broken, plain };
	}, ctx);
}

// Use the actual bundled plugin, replacing only its final network transport.
// No subscription information or provider traffic leaves the test.
test("worker → project ACL → Vault → delivery and revocation", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "notification-test-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const plugin = join(dir, "plugin"),
		file = join(dir, "received");
	await cp(join(import.meta.dirname, ".."), plugin, {
		recursive: true,
		dereference: true,
		filter: (src) => !src.includes("/node_modules/@earendil-works"),
	});
	// Record completion even when ACLs/preferences suppress delivery, so negative
	// checks need neither arbitrary sleeps nor access to the server's clock.
	const done = join(dir, "done"),
		retry = join(dir, "retry");
	await writeFile(done, "");
	const server = join(plugin, "server.ts");
	const dispatch = "await dispatch(session, event, ctx);";
	const code = await readFile(server, "utf8");
	assert.ok(code.includes(dispatch));
	await writeFile(
		server,
		`import {appendFileSync} from 'node:fs';\n` +
			code.replace(dispatch, `${dispatch} appendFileSync(${JSON.stringify(done)}, JSON.stringify(event)+'\\n');`),
	);
	// A second top-level Durable conversation for the real setMain operation.
	const fixture = join(dir, "fixture"),
		secondId = join(dir, "second");

	await mkdir(fixture);
	await writeFile(
		join(fixture, "plugin.json"),
		JSON.stringify({
			name: "test.conversation",
			version: "0.1.0",
			title: "Fixture",
			description: "Test conversation",
			requires: ["pi.harness"],
		}),
	);
	await writeFile(
		join(fixture, "worker.ts"),
		`
		import {writeFileSync, existsSync} from "node:fs";
		import {defineFacet, until, contribute, plugin} from "@earendil-works/pi-roam/v1";
		import {SessionHarness} from "@earendil-works/pi-roam/v1/worker/harness";
		export default defineFacet(host=>contribute(host,plugin("test.conversation").id("create"),self=>{
			const harness = self.registry(SessionHarness);
			self.onLive(async ctx=>{
				if (existsSync(${JSON.stringify(secondId)})) return;
				const h = await until(harness,v=>!!v,ctx);
				const second = await h.durable.commit(tx=>tx.createConversation({ownership:{kind:"ownerless"}}),ctx);
				writeFileSync(${JSON.stringify(secondId)}, String(second.id));
			});
		}));`,
	);
	const push = join(plugin, "push.ts");
	const source = await readFile(push, "utf8");
	assert.ok(source.includes("export async function send("));
	await writeFile(
		push,
		source.slice(0, source.indexOf("export async function send(")) +
			`
		import {appendFileSync, existsSync} from "node:fs";
		export async function send(sub, keys, body, authorize) {
			if (!await authorize()) return 0;
			appendFileSync(${JSON.stringify(file)}, body + "\\n");
			return existsSync(${JSON.stringify(retry)}) ? 503 : 201;
		}`,
	);
	await writeFile(file, "");
	const records = async (path) =>
		(await readFile(path, "utf8"))
			.trim()
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line));

	const received = () => records(file);
	const s = await testServer({ plugins: [TEST_MODEL_PROVIDER, plugin, fixture] }, ctx);
	t.after(() => s.close(ctx));
	const u = await owner(s, ctx),
		{ pi, session, project, broken, plain } = await create(s, u);
	const user = await person(s, { name: "Viewer", in: [project], role: "viewer" }, ctx);
	const issue = (who) =>
		s.host.root(
			async (c) =>
				(await c.get(SignIns, {})).issue(
					{
						person: who.person,
						name: who.name,
						kind: "browser",
						provider: "test",
						subject: "probe",
						label: "Test",
					},
					c,
				),
			ctx,
		);
	const login = await issue(user),
		other = await issue(u);
	const url = `http://127.0.0.1:${s.port}/x/uesyn.notifications/settings`;
	async function call(action, fields = {}, as = login) {
		const res = await fetch(url, {
			method: "POST",
			headers: { Authorization: "Bearer " + as.token, "content-type": "application/json" },
			body: JSON.stringify({ action, ...fields }),
		});
		return res.ok ? res.json() : res.status;
	}
	assert.equal((await call("status")).configured, false);
	const subject = "https://example.com/contact";
	assert.equal((await call("save-contact", { subject, expected: "" })).ok, false);
	assert.equal((await call("save-contact", { subject }, other)).ok, false);
	assert.equal((await call("save-contact", { subject, expected: "" }, other)).ok, true);
	assert.equal((await call("save-contact", { subject: subject + "stale", expected: "" }, other)).ok, false);
	assert.equal((await call("contact")).ok, false);
	assert.equal((await call("contact", {}, other)).subject, subject);
	assert.equal((await call("status")).configured, true);
	const key = await eventually("Vault key", async () => {
		const result = await call("key");
		return result.key && result;
	});
	assert.equal((await call("save-contact", { subject: "", expected: subject }, other)).ok, true);
	assert.equal((await call("status")).configured, false);
	assert.equal((await call("key")).ok, false);
	assert.equal((await call("save-contact", { subject: subject + "2", expected: "" }, other)).ok, true);
	assert.deepEqual(await call("key"), key);
	const subscription = {
		endpoint: "https://fcm.googleapis.com/wp/" + uuidv7(),
		keys: { auth: "a".repeat(22), p256dh: "a".repeat(87) },
	};
	assert.equal((await call("pair", { subscription })).ok, true);
	const nextPair = Date.now() + 15000; // per-person pairing limit
	const [{ challenge }] = await received();
	assert.ok(challenge);
	assert.equal((await call("confirm", { challenge, subscription }, other)).ok, false);
	assert.equal((await call("confirm", { challenge, subscription })).ok, true);
	assert.equal((await call("confirm", { challenge, subscription })).ok, false);
	assert.deepEqual((await call("status", {}, other)).devices, []);
	const current = await call("status");
	assert.equal(current.devices.length, 1);
	await call("remove", { id: current.devices[0].id }, other);
	assert.equal((await call("status")).devices.length, 1);
	const client = await s.client(u, ctx);
	const thing = await s.host.root(
		async (c) => (await c.get(SessionAccess, { session, callerKey: callerKeyOf(user) })).answer.value.agentThing,
		ctx,
	);
	const configure = (f) =>
		client.root(
			async (c) => f(withTicks(await c.get(AgentKind.contract, { workspace: session, thing }), "configure"), c),
			ctx,
		);
	const summary = () =>
		s.host.root(async (c) => (await (await c.get(Things, {})).factsOf({ rows: [session] }, c))[0]?.summary, ctx);
	let main = "1",
		count = 0;
	async function turn(deliver, kind = "complete", during) {
		const before = (await summary())?.answeredAt ?? 0;
		const n = (await received()).length;
		await client.root(async (c) => {
			const agent = await c.get(AgentConversation, { session, conversation: main });
			await withTicks(agent, "send").submit({ parts: ["Test"], whenBusy: "steer", requestId: uuidv7() }, c);
		}, ctx);
		await eventually(`new ${kind} in ${main}`, async () => {
			const now = await summary();
			return (
				now?.main === main && (kind === "failed" ? now.run === "failed" : now.run === "idle" && now.answeredAt > before)
			);
		});
		if (during) await during(n);
		await eventually(`dispatch ${count + 1}`, async () => (await records(done)).length > count);
		const events = await records(done);
		assert.equal(events.length, ++count);
		assert.equal(events.at(-1).main, main);
		assert.equal(events.at(-1).kind, kind);
		assert.deepEqual((await received()).slice(n), deliver ? [{ type: "update", path: [pi, project, session] }] : []);
	}
	await turn(true);
	await client.root(async (c) => {
		const agent = withTicks(await c.get(AgentConversation, { session, conversation: main }), "read");
		await eventually("spawn", () => agent.view.value?.entries?.length);
		// A failed spawn would also produce just one update. Prove the child answered.
		const result = agent.view.value.entries.find((e) => e.kind === "pi.tool-result")?.model?.[0];
		assert.equal(result?.isError, false);
		assert.ok(result.content.some((part) => part.text?.includes("child answer")));
	}, ctx);
	// The first main answer leaves a background subagent working. Its report
	// resumes main; only the second answer should reach the push transport.
	const n = (await received()).length;
	const before = (await summary()).answeredAt;
	await client.root(async (c) => {
		const agent = await c.get(AgentConversation, { session, conversation: main });
		await withTicks(agent, "send").submit({ parts: ["Spawn"], whenBusy: "steer", requestId: uuidv7() }, c);
	}, ctx);
	const first = await eventually("main idle with child working", async () => {
		const row = await summary();
		return row.run === "idle" && row.busy > 0 && row.answeredAt > before && row.answeredAt;
	});
	await eventually("both dispatches settled", async () => (await records(done)).length === count + 2);
	count += 2;
	const last = await summary();
	assert.ok(last.answeredAt > first);
	assert.equal(last.busy, 0);
	assert.deepEqual((await received()).slice(n), [{ type: "update", path: [pi, project, session] }]);
	await configure((agent, c) => agent.setModel({ conversation: main, model: broken }, c));
	await turn(true, "failed");
	await configure((agent, c) => agent.setModel({ conversation: main, model: plain }, c));
	const results = await Promise.all([{ all: false }, { failed: false }].map((patch) => call("prefs", { patch })));
	assert.ok(results.every((r) => r.ok));
	const { prefs } = await call("status");
	assert.equal(prefs.all, false);
	assert.equal(prefs.failed, false);
	await turn(false);
	assert.ok((await call("prefs", { patch: { project: { id: project, selected: true } } })).ok);
	// A stale tab running the old client cannot silence an enrolled device.
	assert.equal((await call("visible", { session })).ok, false);
	await turn(true);
	main = await readFile(secondId, "utf8");
	await configure((agent, c) => agent.setMain({ conversation: main }, c));
	await eventually("main switch", async () => (await summary())?.main === main);
	await turn(true);
	const role = (workspace, value, target) =>
		client.root(
			async (c) =>
				withTicks(await c.get(Workspace, { workspace }), "share").setRole(
					{ ...target, party: { kind: "person", person: user.person }, role: value },
					c,
				),
			ctx,
		);
	await role(session, "none", { thing });
	await turn(false);
	await role(session, "viewer", { thing });
	await role(session, "viewer");
	// Keep session read permission while removing only project visibility.
	await role(project, "none");
	await s.host.root(async (c) => {
		const callerKey = callerKeyOf(user);
		const access = await c.get(SessionAccess, { session, callerKey });
		assert.ok(access.answer.value?.ticks.includes("read"));
		const visible = await (await c.get(Things, {})).answerOf({ workspace: project, thing: project, callerKey }, c);
		assert.ok(!visible?.ticks.includes("present"));
	}, ctx);
	await turn(false);
	await role(project, "viewer");
	await turn(true);
	// The old device must receive nothing once the app proves its new subscription.
	if (Date.now() < nextPair) await wait(nextPair - Date.now());
	const app = { ...subscription, endpoint: subscription.endpoint + "app" };
	assert.ok((await call("pair", { subscription: app })).ok);
	const migrated = await call("confirm", { subscription: app, challenge: (await received()).at(-1).challenge });
	assert.equal(migrated.previous, current.devices[0].fingerprint);
	const after = (await call("status")).devices;
	assert.equal(after.length, 1);
	assert.notEqual(after[0].fingerprint, migrated.previous);
	await s.host.root(
		async (c) => (await c.get(SignIns, {})).revoke({ person: user.person, signIn: login.signIn }, c),
		ctx,
	);
	await turn(false);
	const second = { ...subscription, endpoint: subscription.endpoint + "2" };
	assert.ok((await call("pair", { subscription: second }, other)).ok);
	assert.ok(
		(await call("confirm", { subscription: second, challenge: (await received()).at(-1).challenge }, other)).ok,
	);
	const [{ id }] = (await call("status", {}, other)).devices;
	await writeFile(retry, "");
	await turn(true, "complete", async (n) => {
		// Remove during the actual backoff, not after dispatch has already ended.
		await eventually("503", async () => (await received()).length > n);
		assert.equal((await records(done)).length, count);
		assert.ok((await call("remove", { id }, other)).ok);
	});
	assert.deepEqual((await call("status", {}, other)).devices, []);
	const sw = await fetch(new URL("push/sw.js", url));
	const pwa = await fetch(new URL("/pwa/x/uesyn.notifications/push/sw.js", url));
	assert.equal(pwa.status, 200);
	assert.equal(await pwa.text(), await sw.text());
	assert.equal(sw.status, 200);
	assert.match(sw.headers.get("content-type"), /javascript/);
	assert.doesNotMatch(sw.headers.get("content-security-policy") ?? "", /\bsandbox\b/i);
	assert.equal(s.errors.length, 0);
});
