import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
	defineFacet,
	contribute,
	forbidden,
	callerKeyOf,
	until,
	withAbortSignal,
	Workspace,
	type Context,
	type JsonValue,
	type Ctx,
	type PiRoamPrincipal,
	type PersonId,
	type SignInId,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	Http,
	ServerRuntime,
	OwnerAccess,
	OneThing,
	PersonsRemoved,
	SessionAccess,
	Things,
	WorkspaceKindOf,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { events, service, scope, api } from "./contract.ts";
import { notificationsPlugin as p } from "./plugin.ts";
import { contactFields, serveStore, Store } from "./store.ts";
import { admission, fanOut, deliveryPool, retryDelivery, schedule } from "./delivery.ts";
import { messages } from "./messages.ts";
import { worker } from "./sw.ts";
import { generate, send, subscription, type Subscription } from "./push.ts";
import { completionState, validSubject, defaults, preferences, selected, type Preferences } from "./policy.ts";

type Device = {
	id: string;
	person: PersonId;
	login: SignInId;
	label: string;
	fingerprint: string;
	token: string;
	created: number;
};
type Identity = { person: PersonId; login: SignInId };
type Root = Ctx<PiRoamPrincipal>;
type Event = { kind: "complete" | "failed"; main: string; id: string; answeredAt?: number };
type Pair = { challenge: string; digest: string; expires: number };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const row = (key: string, value: unknown) => ({ key, data: JSON.stringify(value) });
const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const ok = (code: number) => code >= 200 && code < 300;
async function contact(c: Root) {
	return (await c.get(Store, {})).contact({}, c);
}
async function activeSubject(c: Root) {
	const { subject, open } = await contact(c);
	return open && validSubject(subject) ? subject : "";
}

// Merge only the controls the caller actually touched, inside serial().
function patchPreferences(current: Preferences, input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("patch");
	const next = { ...current };
	for (const [field, value] of Object.entries(input)) {
		if (field === "project") {
			const { id, selected } = value;
			if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || typeof selected !== "boolean")
				throw Error("project");
			next.projects = selected ? [...new Set([...next.projects, id])] : next.projects.filter((p) => p !== id);
		} else if ((field === "all" || field === "complete" || field === "failed") && typeof value === "boolean")
			next[field] = value;
		else throw Error("patch");
	}
	return preferences(next);
}

async function vault(c: Root) {
	const secrets = await c.get(Secrets, {});
	const thing = (await c.get(OneThing, { kind: service.name })).thing.value;
	if (!thing) throw Error("not ready");
	return { secrets, thing };
}

// Full snapshots for fan-out, enrollment and GC. A delivery attempt only needs
// the VAPID key, then a fresh device + preferences read just before sending.
async function snapshot(c: Root, keys?: string[]) {
	const store = await c.get(Store, {});
	const records = keys ? await store.lookup({ keys }, c) : await store.all({}, c);
	const byKey = new Map(records.map((r) => [r.key, r.data]));
	const get = (key: string) => {
		const data = byKey.get(key);
		return data === undefined ? undefined : JSON.parse(data);
	};
	const devices = records.filter((r) => r.key.startsWith("d:")).map((r) => get(r.key) as Device);
	const key = get("vapid") as { token: string; publicKey: string } | undefined;
	const prefs = (person: PersonId): Preferences => preferences(get("p:" + person) ?? defaults);
	async function change(put: ReturnType<typeof row>[], drop: Device[], remove: string[] = []) {
		await store.change(
			{
				put: [...put, ...drop.map((d) => row("gc:" + d.id, d.token))],
				remove: [...remove, ...drop.map((d) => "d:" + d.id)],
			},
			c,
		);
	}
	return { store, records, devices, key, prefs, change };
}

async function database(c: Root) {
	const { secrets, thing } = await vault(c);
	const { store, records, devices, key, prefs, change } = await snapshot(c);
	async function save(value: unknown, commit: (token: string) => Promise<void>) {
		const bytes = Buffer.from(JSON.stringify(value));
		const token = await secrets.put({ thing, value: bytes }, c).finally(() => bytes.fill(0));
		try {
			await commit(token);
		} catch (error) {
			// A lost acknowledgement is not proof that the transaction failed.
			// Only compensate after a fresh read, otherwise defer to periodic GC.
			try {
				const fresh = await database(c);
				if (fresh.thing === thing && fresh.key?.token !== token && !fresh.devices.some((d) => d.token === token))
					await secrets.remove({ thing, token }, c);
			} catch {
				/* A cancelled context or unavailable vault is retried by reconciliation. */
			}
			throw error;
		}
	}
	async function reconcile() {
		// This Thing is exclusively ours. Only use a full snapshot under serial().
		// Even if the very first key write failed there may be an orphan put.
		if (!key && devices.length) throw Error("missing key");
		await secrets.keepOnly({ thing, tokens: [...(key ? [key.token] : []), ...devices.map((d) => d.token)] }, c);
		const cleared = records.filter((r) => r.key.startsWith("gc:")).map((r) => r.key);
		if (cleared.length) await store.change({ put: [], remove: cleared }, c);
	}
	return { secrets, thing, key, devices, prefs, save, change, reconcile };
}
async function signed(c: Root, { person, login }: Identity) {
	const auth = await c.get(SignIns, {});
	let after: string | undefined;
	do {
		const page = await auth.rows.ofPersonByLastUse.page({ person }, 100, c, after ? { after } : {});
		const match = page.items.find((item) => item.signIn === login);
		if (match) return match;
		after = page.next;
	} while (after !== undefined);
}
async function projectOf(c: Root, session: SessionId, person: PersonId, event: Event) {
	const callerKey = callerKeyOf({ kind: "person", person });
	const access = await c.get(SessionAccess, { session, callerKey });
	const things = await c.get(Things, {});
	const [facts] = await things.factsOf({ rows: [session] }, c);
	const summary = (facts?.summary ?? null) as SessionSummary | null;
	if (summary?.main !== event.main) return;
	// A new run can start during fan-out or retry backoff.
	if (event.kind === "complete" && completionState(event, summary) !== "send") return;
	const parent = (await c.get(Workspace, { workspace: session })).info.value.parent;
	if (!parent || (await c.get(WorkspaceKindOf, { workspace: parent })).kind.value !== Project.name) return;
	const visible = await things.answerOf({ workspace: parent, thing: parent, callerKey }, c);
	if (visible?.ticks.includes("present") && access.answer.value?.ticks.includes("read")) return parent;
}

export default defineFacet((host) => {
	let runtime: { readonly value: ServerRuntime };
	thingServer(host, service, {
		implement: () => ({}),
		policy: {
			value: {
				fields: contactFields,
				messages,
				convert: async (_thing, { subject }) => {
					if (!subject) return {};
					if (subject.kind === "invalid") return { subject: { kind: "leftOut", why: subject.why } };
					if (!validSubject(subject.value))
						return { subject: { kind: "leftOut", why: messages.message("invalidContact") } };
					return { subject: { kind: "converted", value: subject.value } };
				},
				read: async (_thing, c) => ({ subject: (await contact(c)).subject }),
				apply: async (_thing, { subject }, c) => {
					if (subject === undefined) return {};
					await (await c.get(Store, {})).setContact({ subject }, c);
					return { subject: { kind: "written" } };
				},
			},
			lock: { withholds: [] },
		},
	});
	serveStore(host);
	// Serialize mutations through one owner. No network I/O under this lock.
	let tail = Promise.resolve();
	function serial<T>(work: () => Promise<T>) {
		const next = tail.then(work);
		tail = next.then(
			() => {},
			() => {},
		);
		return next;
	}
	const pending = new Map<SignInId, Pair>(),
		limits = new Map<string, number>();
	function throttle(key: string, ms: number) {
		if ((limits.get(key) ?? 0) > Date.now()) throw Error("rate");
		limits.set(key, Date.now() + ms);
	}
	async function remove(id: string, ctx: Context) {
		await serial(() =>
			runtime.value.host.root(async (c) => {
				const db = await snapshot(c, ["d:" + id]);
				await db.change([], db.devices);
			}, ctx),
		);
	}
	async function transmit(
		c: Root,
		sub: Subscription,
		body: object,
		authorize: () => Promise<boolean>,
		expires: number,
	) {
		const { thing, secrets } = await vault(c);
		const { key } = await snapshot(c, ["vapid"]);
		const subject = await activeSubject(c);
		if (!subject || !key) throw Error("not configured");
		return withSecret(
			secrets,
			{ thing, token: key.token },
			(bytes) =>
				send(
					sub,
					{ subject, publicKey: key.publicKey, privateKey: parse(bytes) },
					JSON.stringify(body),
					async () => (await authorize()) && (await activeSubject(c)) === subject,
					expires,
					c.abortSignal,
				),
			c,
		);
	}
	async function sessionPath(c: Root, session: SessionId) {
		const path: WorkspaceId[] = [];
		let workspace: WorkspaceId | null = session;
		while (workspace !== null) {
			path.push(workspace);
			workspace = (await c.get(Workspace, { workspace })).info.value.parent;
		}
		return path.reverse();
	}
	async function deliver(
		c: Root,
		d: Device,
		job?: { session: SessionId; event: Event; project: string; expires: number },
	) {
		const { secrets, thing } = await vault(c);
		const body = job ? { type: "update", path: await sessionPath(c, job.session) } : { type: "test" };
		const code = await withSecret(
			secrets,
			{ thing, token: d.token },
			(bytes) =>
				transmit(
					c,
					subscription(parse(bytes)),
					body,
					async () => {
						if (c.abortSignal?.aborted || !(await signed(c, d))) return false;
						if (job && (await projectOf(c, job.session, d.person, job.event)) !== job.project) return false;
						const db = await snapshot(c, ["d:" + d.id, "p:" + d.person]);
						return (
							!c.abortSignal?.aborted &&
							db.devices.some((x) => x.id === d.id && x.login === d.login && x.person === d.person) &&
							(!job || selected(db.prefs(d.person), job.event.kind, job.project))
						);
					},
					job?.expires ?? Date.now() + 60000,
				),
			c,
		);
		if (code === 404 || code === 410) await remove(d.id, c);
		return code;
	}
	let lifetime: Context | undefined;
	const reserve = admission();
	const attempt = deliveryPool(4);
	const nextStart = new Map<string, number>();
	async function dispatch(session: SessionId, event: Event, ctx: Context) {
		const started = Date.now(),
			expires = started + 300000;
		const start = schedule(nextStart, session, started, expires);
		if (start === undefined) return;
		// Let the session reporter publish its facts, even on the first call.
		await wait(start - started, undefined, { signal: ctx.abortSignal });
		await runtime.value.host.root(async (c) => {
			if (event.kind === "complete") {
				const { activity } = await c.get(Workspace, { workspace: session });
				if (!activity) return;
				const remaining = expires - Date.now();
				if (remaining <= 0) return;
				const bounded = withAbortSignal(AbortSignal.timeout(remaining), c);
				const state = (summary: JsonValue) => completionState(event, summary as SessionSummary | null);
				const row = await until(activity, (row) => state(row.summary) !== "wait", bounded);
				if (state(row.summary) !== "send") return;
			}
			const db = await snapshot(c);
			await fanOut(
				db.devices,
				async (d) => {
					if (d.created > started || c.abortSignal?.aborted) return;
					const project = await attempt(async () => {
						if (c.abortSignal?.aborted || Date.now() >= expires || !(await signed(c, d))) return;
						return projectOf(c, session, d.person, event);
					});
					if (!project || !selected(db.prefs(d.person), event.kind, project)) return;
					const job = { session, event, project, expires };
					await retryDelivery(
						() =>
							attempt(async () => {
								if (c.abortSignal?.aborted || Date.now() >= expires) return 0;
								return deliver(c, d, job);
							}),
						expires,
						c.abortSignal,
					);
				},
				() => !c.abortSignal?.aborted && Date.now() < expires,
			);
		}, ctx);
	}
	// The worker may idle out while an accepted notification waits its turn.
	// Scope that work to this server facet, not to the reporting RPC.
	async function enqueue(session: SessionId, event: Event, ctx: Context) {
		const release = reserve(session);
		if (!release) return;
		try {
			throttle(`event:${session}:${event.main}:${event.kind}:${event.id}`, 300000);
			await dispatch(session, event, ctx);
		} catch {
			/* Duplicate or interrupted. Delivery must never fail the run. */
		} finally {
			release();
		}
	}
	host.serve(events, ({ session }, principal) => {
		if (principal.kind !== "worker" || principal.session !== session) throw forbidden("session worker only");
		return {
			notify: async (event, ctx) => {
				if (!lifetime || lifetime.abortSignal?.aborted || ctx.abortSignal?.aborted) return null;
				if (!/^\d+$/.test(event.id) || !/^\d+$/.test(event.main)) return null;
				void enqueue(session, event, lifetime);
				return null;
			},
		};
	});
	async function settings(c: Root, identity: Identity, input: Record<string, unknown>): Promise<JsonValue> {
		const { person, login } = identity;
		const auth = await signed(c, identity);
		if (!auth) throw Error("signed out");
		const action = input.action;
		if (action === "contact" || action === "save-contact") {
			const access = await c.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
			if (!access.owner.value) throw forbidden("owner only");
			const current = await contact(c);
			if (action === "contact") return current;
			if (current.locked || !current.open || !validSubject(input.subject)) throw Error("contact unavailable");
			const store = await c.get(Store, {});
			if (!access.owner.value) throw forbidden("owner only");
			if (!validSubject(input.expected)) throw Error("Expected contact required");
			await store.setContact({ subject: input.subject, expected: input.expected }, c);
			return { ok: true };
		}
		if (action === "status") {
			const db = await database(c);
			return {
				configured: !!(await activeSubject(c)),
				prefs: db.prefs(person),
				devices: db.devices
					.filter((d) => d.person === person)
					.map((d) => ({ id: d.id, label: d.label, fingerprint: d.fingerprint, current: d.login === login })),
			};
		}
		if (action === "prefs" || action === "remove")
			return serial(async () => {
				const db = await database(c);
				if (action === "prefs")
					await db.change([row("p:" + person, patchPreferences(db.prefs(person), input.patch))], []);
				else {
					const drop = db.devices.filter((d) => d.person === person && d.id === input.id);
					for (const d of drop) pending.delete(d.login);
					await db.change([], drop);
				}
				return { ok: true };
			});
		if (!(await activeSubject(c))) throw Error("subject");
		if (action === "key")
			return serial(async () => {
				const db = await database(c);
				if (db.key) {
					// Distinguish a lost key from first use. Do not subscribe with a dead public key.
					await withSecret(db.secrets, { token: db.key.token, thing: db.thing }, () => true, c);
					return { key: db.key.publicKey };
				}
				if (db.devices.length) throw Error("missing key");
				const { publicKey, privateKey } = generate();
				await db.save(privateKey, (token) => db.change([row("vapid", { publicKey, token })], []));
				return { key: publicKey };
			});
		if (action === "test") {
			throttle("test:" + person, 10000);
			const d = (await database(c)).devices.find((d) => d.person === person && d.login === login);
			return { ok: !!d && ok(await deliver(c, d)) };
		}
		const sub = subscription(input.subscription),
			digest = hash(JSON.stringify(sub));
		if (action === "pair") {
			throttle("pair:" + person, 15000);
			throttle("endpoint:" + hash(sub.endpoint), 15000);
			const challenge = randomUUID(),
				expires = Date.now() + 60000;
			pending.set(login, { challenge, digest, expires });
			const code = await transmit(
				c,
				sub,
				{ type: "pair", challenge },
				async () => !!(await signed(c, identity)),
				expires,
			);
			return { ok: ok(code) };
		}
		if (action === "confirm")
			return serial(async () => {
				const proof = pending.get(login);
				pending.delete(login);
				if (
					!proof ||
					proof.expires <= Date.now() ||
					proof.digest !== digest ||
					proof.challenge !== input.challenge
				)
					throw Error("confirmation");
				const db = await database(c),
					fingerprint = hash(sub.endpoint);
				if (db.devices.some((d) => d.fingerprint === fingerprint && (d.person !== person || d.login !== login)))
					throw Error("already bound");
				const old = db.devices.filter((d) => d.login === login && d.person === person);
				if (!old.length && db.devices.filter((d) => d.person === person).length >= 12) throw Error("device limit");
				if (!(await signed(c, identity))) throw Error("signed out");

				const id = randomUUID();
				await db.save(sub, (token) =>
					db.change(
						[row("d:" + id, { person, login, id, token, label: auth.label, fingerprint, created: Date.now() })],
						old,
					),
				);
				// The page may retire only the endpoint this confirmation actually displaced.
				return { ok: true, previous: old[0]?.fingerprint };
			});
		throw Error("unknown action");
	}
	contribute(host, p.id("api"), (self) => {
		runtime = self.registry(ServerRuntime);
		const data = Buffer.from(worker);
		self.contribute(Http, {
			routes: {
				["GET " + scope + "sw.js"]: {
					public: true,
					handler: async () => ({
						kind: "bytes",
						mime: "text/javascript",
						size: data.length,
						// Match the host worker: inline bytes get a sandbox CSP (opaque origin).
						headers: { "Cache-Control": "no-cache" },
						read: async (o, n) => data.subarray(o, o + n),
					}),
				},
				["POST " + api]: {
					handler: async (req, ctx) => {
						const user = ctx.principal as PiRoamPrincipal;
						if (user.kind !== "person" || !user.signIn || !req.headers.get("authorization")?.startsWith("Bearer "))
							return { kind: "error", status: 403 };
						const id = { person: user.person, login: user.signIn };
						try {
							const input = await req.json(20000);
							const value = await runtime.value.host.root(
								(c) => settings(c, id, input as Record<string, unknown>),
								ctx,
							);
							return { kind: "json", value };
						} catch {
							return { kind: "json", value: { ok: false } };
						}
					},
				},
			},
		});
		self.contribute(PersonsRemoved, (persons, ctx) =>
			serial(() =>
				runtime.value.host.root(async (c) => {
					const db = await database(c);
					await db.change(
						[],
						db.devices.filter((d) => persons.includes(d.person)),
						persons.map((id) => "p:" + id),
					);
				}, ctx),
			),
		);
		self.onLive(async (ctx) => {
			lifetime = ctx;
			while (!ctx.abortSignal?.aborted) {
				await wait(60000, undefined, { signal: ctx.abortSignal }).catch(() => {});
				if (ctx.abortSignal?.aborted) return;
				for (const [k, v] of nextStart) if (v <= Date.now()) nextStart.delete(k);
				for (const [k, v] of limits) if (v <= Date.now()) limits.delete(k);
				for (const [k, v] of pending) if (v.expires <= Date.now()) pending.delete(k);
				try {
					await serial(() =>
						runtime.value.host.root(async (c) => {
							const db = await database(c);
							const expired = [];
							for (const d of db.devices) {
								try {
									if (!(await signed(c, d))) expired.push(d);
								} catch {
									/* Unknown is not revoked. */
								}
							}
							if (expired.length) await db.change([], expired);
							await (expired.length ? await database(c) : db).reconcile();
						}, ctx),
					);
				} catch {
					/* Keep the loop alive on transient failures. Never log vault contents. */
				}
			}
		});
	});
});
