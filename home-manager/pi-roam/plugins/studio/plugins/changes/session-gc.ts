import type { Context, Reference } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Personal } from "./personal.ts";
import { machineCall } from "./machine.ts";

// No checkout or former user's authority is needed. The private ledger alone
// selects the home, hashed scope and exact volume, never the triggering client.
export async function drainRemoved(
	store: Reference<typeof Personal>,
	machine: string,
	on: MachineHost,
	check: () => Promise<void>,
	ctx: Context,
) {
	for (const { job, directory } of await store.garbage({ machine }, ctx)) {
		await check();
		const ok = await machineCall(
			on,
			on.home,
			directory.storage,
			{ kind: "destroy", homeId: directory.homeId, volume: directory.volume },
			ctx,
		).catch(() => false);
		if (ok) await store.finished({ machine, job }, ctx);
	}
}
