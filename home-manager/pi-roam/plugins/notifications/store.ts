import {
	bool,
	opt,
	arr,
	method,
	obj,
	str,
	query,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { checkLocks, effectsOpen, policySnapshot, OneThing } from "@earendil-works/pi-roam/v1/server";
import { validSubject } from "./policy.ts";
import { service } from "./contract.ts";
import { notificationsPlugin as p } from "./plugin.ts";
const fields = { key: str(), data: str() };
const table = p.table("records", { version: 1, columns: fields, key: ["key"] });
export const contactFields = { subject: str({ max: 512 }) };
const contactTable = p.table("contact", { version: 1, columns: { key: str(), subject: str() }, key: ["key"] });
const singleton = { key: "service" };
export const Store = p.local("records-store", {
	version: 2,
	params: {},
	members: {
		contact: method(obj({}), obj({ ...contactFields, locked: bool(), open: bool() })),
		setContact: method(obj({ ...contactFields, expected: opt(contactFields.subject) })),
		all: method(obj({}), arr(obj(fields))),
		lookup: method(obj({ keys: arr(str()) }), arr(obj(fields))),
		change: method(obj({ put: arr(obj(fields)), remove: arr(str()) })),
	},
});
export function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_, self) => {
		const rows = self.table(table);
		const contacts = self.table(contactTable);
		const policy = policySnapshot(self),
			seed = self.get(OneThing, { kind: service.name }),
			open = effectsOpen(self, service.name);
		return {
			contact: (_, ctx) =>
				self.tx(
					async (tx) => ({
						subject: (await tx.get(contacts, singleton))?.subject ?? "",
						locked: policy.value?.locked.has(service.name) ?? true,
						open: open.value,
					}),
					ctx,
				),
			setContact: ({ subject, expected }, ctx) =>
				self.tx(async (tx) => {
					if (!validSubject(subject)) throw Error("Invalid contact");
					const from = (await tx.get(contacts, singleton))?.subject ?? "";
					if (expected !== undefined && expected !== from) throw Error("Contact changed");
					tx.check(() =>
						checkLocks(policy, service.name, seed.thing.value, [{ field: "subject", from, to: subject }], ctx),
					);
					tx.put(contacts, { ...singleton, subject });
					return null;
				}, ctx),
			lookup: ({ keys }, ctx) =>
				self.tx(async (tx) => {
					const result = [];
					for (const key of keys) {
						const record = await tx.get(rows, { key });
						if (record) result.push(record);
					}
					return result;
				}, ctx),
			all: async (_, ctx) => {
				const result = [];
				for await (const row of rows.rows(query(table), ctx)) result.push(row);
				return result;
			},
			change: ({ put, remove }, ctx) =>
				self.tx(async (tx) => {
					for (const key of remove) tx.delete(rows, { key });
					for (const row of put) tx.put(rows, row);
					return null;
				}, ctx),
		};
	});
}
