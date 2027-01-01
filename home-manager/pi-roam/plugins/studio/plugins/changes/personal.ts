// Private server contract. The service supplies the authorized identity, resolved
// commit and verified display version; none are caller-selected storage keys.
import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	SessionId,
	TypedPath,
	str,
	union,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { storageId, Version } from "./version.ts";
import { changes } from "./plugin.ts";

const id = str({ min: 1 });
const owner = obj({
	person: PersonId,
	session: SessionId,
	machine: MachineId,
	worktree: id,
	folder: TypedPath,
	commit: opt(id),
});
export type ReviewOwner = Static<typeof owner>;
export function ownerKey(o: ReviewOwner) {
	// Equality only: no machine path is stored or reconstructed from this key.
	// Preserve existing working tree keys. Only commit reviews add a dimension.
	const key: string[] = [o.person, o.session, o.machine, o.worktree, o.folder];
	if (o.commit) key.push(o.commit);
	return storageId(JSON.stringify(key));
}
export const Directory = obj({ storage: id, homeId: id, volume: id });
const range = obj({ base: id, epoch: id });
const mark = obj({ path: id, generation: int({ min: 1 }), version: union([Version, nul()]) });
export const Personal = changes.local("personal-review", {
	version: 5,
	params: {},
	members: {
		garbage: method(obj({ machine: id }), arr(obj({ job: id, directory: Directory }))),
		finished: method(obj({ machine: id, job: id })),
		principals: method(obj({}), obj({ sessions: arr(SessionId), people: arr(PersonId) })),
		remove: method(union([obj({ session: SessionId }), obj({ person: PersonId })])),
		// Omit expected only on initial discovery. A second concurrent opener
		// receives the winner even if HEAD moved during discovery.
		select: method(obj({ owner, base: id, expected: opt(id) }), union([range, nul()])),
		// A point lookup returns generation zero for a path with no progress yet.
		lookup: method(obj({ owner, path: opt(id) }), union([obj({ range, generation: int({ min: 0 }) }), nul()])),
		read: method(obj({ owner }), union([obj({ range, marks: arr(mark) }), nul()])),
		mark: method(
			obj({ owner, epoch: id, path: id, expected: int({ min: 0 }), version: union([Version, nul()]) }),
			bool(),
		),
	},
});
