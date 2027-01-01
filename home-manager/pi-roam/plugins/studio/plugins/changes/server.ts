import {
	type Context,
	EpochMs,
	oneOf,
	obj,
	opt,
	callerKeyOf,
	contribute,
	defineFacet,
	eq,
	int,
	json,
	nul,
	union,
	PersonId,
	SessionId,
	sessionOf,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
import { randomUUID } from "node:crypto";
import { OneThing, People, PersonsRemoved, Things, WorkspaceChanges } from "@earendil-works/pi-roam/v1/server";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { drainRemoved } from "./session-gc.ts";
import { storageId, Version } from "./version.ts";
import { serveReview } from "./service.ts";
import { Personal, ownerKey, Directory } from "./personal.ts";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { changes, comparisonPreference } from "./plugin.ts";

// Keep the existing hashed tombstones compatible with Pi's caller keys.
const removedPerson = (person: PersonId) => storageId(callerKeyOf({ kind: "person", person }));

// Separate from legacy checkpoint storage. Epochs never point to a machine volume.
const bases = changes.table("personal-bases", {
	version: 1,
	key: ["scope"],
	columns: { scope: str(), session: SessionId, person: PersonId, base: str(), epoch: str() },
	indexes: { by_session: ["session", "scope"], by_person: ["person", "scope"] },
});
const progress = changes.table("personal-progress", {
	version: 1,
	key: ["epoch", "path"],
	columns: { epoch: str(), path: str(), generation: int(), version: json(union([Version, nul()]), { version: 1 }) },
});

// Deletion-only compatibility for previously installed development builds.
// Keep their table layouts intact; never serve or create snapshots.
const id = str({ min: 1 });
const pin = obj({ volume: id, oid: str({ min: 64, max: 64 }), type: oneOf("blob", "tree") });

const Mark = obj({ version: Version, pin: opt(pin) });
const generation = int({ min: 0, max: Number.MAX_SAFE_INTEGER });

const RecordData = obj({ generation, operation: str(), at: EpochMs, mark: union([Mark, nul()]) });
const paths = changes.table("review-paths", {
	version: 1,
	columns: { scope: str(), path: str(), base: str(), record: json(RecordData, { version: 1 }) },
	key: ["scope", "path"],
});

const floors = changes.table("review-floors", {
	version: 1,
	key: ["scope"],
	columns: { scope: str(), floor: int() },
});

const leases = changes.table("review-leases", {
	version: 1,
	key: ["scope", "operation"],
	columns: { scope: str(), operation: str(), volume: str(), path: str(), expected: int(), until: int() },
});

// One entry per scope, not per path. Both removal hooks use indexed prefixes.
const scopes = changes.table("review-scopes", {
	version: 1,
	key: ["session", "person", "scope"],
	columns: { session: SessionId, person: PersonId, scope: str() },
	indexes: { by_person: ["person", "session", "scope"] },
});
// Fence in-flight initializations after permanent deletion.
const removed = changes.table("review-removed", {
	version: 1,
	key: ["session"],
	columns: { session: str() },
});
// Not leases: even an empty store belongs to its session until permanent removal.
const volumes = changes.table("review-volumes", {
	version: 1,
	key: ["session", "storage", "homeId"],
	columns: { session: str(), storage: str(), homeId: str(), volume: str(), machine: str() },
});
const garbage = changes.table("review-directory-gc", {
	version: 1,
	key: ["machine", "job"],
	indexes: { by_attempt: ["machine", "attempted", "job"] },
	columns: { machine: str(), job: str(), attempted: int(), directory: json(Directory, { version: 1 }) },
});

export default defineFacet((host, facet) => {
	facet.contribute(Preferences, [comparisonPreference]);
	contribute(host, changes.id("cleanup"), (self) => {
		const machines = self.registry(MachineConnections);
		const device = self.get(OneThing, { kind: ThisDevice.name });
		const things = self.get(Things, {});
		const people = self.get(People, {});

		const personal = self.get(Personal, {});
		async function remove(subject: { session: SessionId } | { person: PersonId }, ctx: Context) {
			await personal.remove(subject, ctx);
		}
		const wake = self.writable(0);
		// Only the durable handoff belongs to the removal hooks. This routine
		// coalesces notifications and ends with the plugin, not a person's tab.
		self.on(wake, async (_, ctx) => {
			const machine = device.thing.value;
			if (!machine) return;
			const on = await reachMachine(things, machines.value, await things.pi({}, ctx), machine, ctx);
			if (on) await drainRemoved(personal, machine, on, async () => {}, ctx);
		});
		self.contribute(SessionRemoved, async (session, ctx) => {
			await remove({ session }, ctx);
		});
		self.contribute(WorkspaceChanges, {
			owner: changes.name,
			changed: async ({ change, workspaces }, ctx) => {
				if (change !== "removed") return;
				for (const { workspace, kind } of workspaces) {
					if (kind !== SessionWorkspace.name) continue;
					// Either notification may arrive first, or be replayed.
					await remove({ session: sessionOf(workspace) }, ctx);
					wake.set(wake.value + 1);
				}
			},
		});
		self.contribute(PersonsRemoved, async (persons, ctx) => {
			for (const person of persons) await remove({ person }, ctx);
			wake.set(wake.value + 1);
		});
		// Events during downtime aren't always queued. Archived workspaces
		// are present in archivedOf; only absence means permanent removal.
		self.onLive(async (ctx) => {
			const { sessions, people: users } = await personal.principals({}, ctx);
			const found = await things.archivedOf({ workspaces: sessions }, ctx);
			const present = new Set(found.map((row) => row.workspace));
			for (const session of sessions) if (!present.has(session)) await remove({ session }, ctx);
			for (const person of users) if (!(await people.named({ person }, ctx))) await remove({ person }, ctx);
			wake.set(wake.value + 1);
		});
	});
	serveReview(host);
	host.serve(Personal, (_, self) => {
		const index = self.table(paths);
		const resets = self.table(floors);
		const reservations = self.table(leases);

		const known = self.table(scopes);
		const queue = self.table(garbage);
		const owners = self.table(volumes);
		const ranges = self.table(bases);
		const marks = self.table(progress);
		const gone = self.table(removed);
		return {
			garbage: ({ machine }, ctx) =>
				self.tx(async (tx) => {
					// Rotate failed volumes behind untried jobs; a crash leaves all jobs intact.
					const jobs = [];
					for await (const row of tx.rows(
						queue,
						query(garbage)
							.where((g) => eq(g.machine, machine))
							.orderBy((g) => g.attempted),
					)) {
						jobs.push(row);
						if (jobs.length === 8) break;
					}
					for (const row of jobs) tx.update(queue, { machine, job: row.job }, { attempted: Date.now() });
					return jobs.map(({ job, directory }) => ({ job, directory }));
				}, ctx),
			finished: ({ machine, job }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(queue, { machine, job });
					return null;
				}, ctx),
			principals: (_, ctx) =>
				self.tx(async (tx) => {
					const sessions = new Set<SessionId>(),
						people = new Set<PersonId>();
					for await (const row of tx.rows(ranges, query(bases))) {
						sessions.add(row.session);
						people.add(row.person);
					}
					for await (const row of tx.rows(known, query(scopes))) {
						sessions.add(row.session);
						people.add(row.person);
					}
					return { sessions: [...sessions], people: [...people] };
				}, ctx),
			remove: (subject, ctx) =>
				self.tx(async (tx) => {
					const session = "session" in subject;
					const tombstone = { session: session ? storageId(subject.session) : removedPerson(subject.person) };
					if (!(await tx.get(gone, tombstone))) tx.put(gone, tombstone);
					const keys = [];
					const selection = session
						? query(scopes).where((s) => eq(s.session, subject.session))
						: query(scopes).where((s) => eq(s.person, subject.person));
					for await (const row of tx.rows(known, selection)) keys.push(row);
					for (const row of keys) {
						const { scope } = row;
						tx.deleteWhere(index, (p) => eq(p.scope, scope));
						tx.deleteWhere(reservations, (l) => eq(l.scope, scope));
						tx.delete(resets, { scope });
						const session = storageId(row.session),
							storage = storageId(scope);
						for await (const { machine, volume, homeId } of tx.rows(
							owners,
							query(volumes)
								.where((v) => eq(v.session, session))
								.where((v) => eq(v.storage, storage)),
						)) {
							tx.put(queue, { machine, job: randomUUID(), attempted: 0, directory: { storage, homeId, volume } });
							tx.delete(owners, { session, storage, homeId });
						}
						tx.delete(known, row);
					}

					const personal = session
						? query(bases).where((b) => eq(b.session, subject.session))
						: query(bases).where((b) => eq(b.person, subject.person));
					for await (const { epoch, scope } of tx.rows(ranges, personal)) {
						tx.deleteWhere(marks, (m) => eq(m.epoch, epoch));
						tx.delete(ranges, { scope });
					}
					return null;
				}, ctx),
			select: ({ owner, base, expected }, ctx) =>
				self.tx(async (tx) => {
					if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base)) return null;
					if (owner.commit && owner.commit !== base) return null;
					const { session, person } = owner;
					if (
						(await tx.get(gone, { session: storageId(session) })) ||
						(await tx.get(gone, { session: removedPerson(person) }))
					)
						return null;
					const scope = ownerKey(owner);
					const current = await tx.get(ranges, { scope });
					if (expected !== undefined && current?.epoch !== expected) return null;
					if (current && (expected === undefined || current.base === base))
						return { base: current.base, epoch: current.epoch };
					const next = { base, epoch: randomUUID() };
					if (current) {
						tx.deleteWhere(marks, (m) => eq(m.epoch, current.epoch));
						tx.update(ranges, { scope }, next);
					} else tx.put(ranges, { scope, session, person, ...next });
					return next;
				}, ctx),
			lookup: ({ owner, path }, ctx) =>
				self.tx(async (tx) => {
					const range = await tx.get(ranges, { scope: ownerKey(owner) });
					if (!range) return null;
					const { base, epoch } = range;
					const mark = path === undefined ? undefined : await tx.get(marks, { epoch, path });
					return { range: { base, epoch }, generation: mark?.generation ?? 0 };
				}, ctx),
			read: ({ owner }, ctx) =>
				self.tx(async (tx) => {
					const range = await tx.get(ranges, { scope: ownerKey(owner) });
					if (!range) return null;
					const result = [];
					for await (const { path, generation, version } of tx.rows(
						marks,
						query(progress).where((m) => eq(m.epoch, range.epoch)),
					)) {
						result.push({ path, generation, version });
					}
					return { range: { base: range.base, epoch: range.epoch }, marks: result };
				}, ctx),
			mark: ({ owner, epoch, path, expected, version }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(ranges, { scope: ownerKey(owner) }))?.epoch !== epoch) return false;
					const old = await tx.get(marks, { epoch, path });
					if ((old?.generation ?? 0) !== expected || !Number.isSafeInteger(expected + 1)) return false;
					// Undo advances the generation so an old display cannot resurrect a mark.
					if (!version && !old?.version) return false;
					const next = { generation: expected + 1, version };
					if (old) tx.update(marks, { epoch, path }, next);
					else tx.put(marks, { epoch, path, ...next });
					return true;
				}, ctx),
		};
	});
});
