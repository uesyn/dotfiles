import {
	invalid,
	type Context,
	EpochMs,
	epochNow,
	eq,
	FolderColumn,
	type PiRoamPrincipal,
	PersonId,
	query,
	reportError,
	type StoreSelf,
	SessionId,
	sleep,
	type Static,
	str,
	obj,
	type Tx,
	WorkspaceId,
	pathBelow,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Things, placedFolder } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	reachMachine,
	machineAnswer,
	machineAvailable,
} from "@earendil-works/pi-roam/v1/server/environments";
import { sessionsPlugin } from "./plugin.ts";
import { Agents, Settings } from "./tables.ts";
import { DefaultsStore } from "./defaults.ts";
import { pages } from "./pages.ts";
import { runner } from "./worktree-runner.ts";
import { messages } from "./messages.ts";
import { CleanupPrompt } from "./worktrees.ts";
import { cleanCheckout } from "./worktree-clean.ts";

const fields = {
	person: PersonId,
	machine: str<MachineId>(),
	folder: FolderColumn,
	workspace: WorkspaceId,
	parent: WorkspaceId,
	root: str(),
	branch: str(),
	token: str(),
};
export const Receipt = obj(fields);
const Ledger = sessionsPlugin.table("owned-worktrees", {
	version: 1,
	columns: { ...fields, created: EpochMs, owner: str<SessionId>() },
	key: ["machine", "folder"],
});
type Entry = Static<typeof Receipt> & { owner: SessionId; created: EpochMs };
const TTL = 300_000;

export function worktreeLedger(self: StoreSelf<PiRoamPrincipal>) {
	const agents = self.table(Agents),
		settings = self.table(Settings),
		ledger = self.table(Ledger);
	const things = self.get(Things, {}),
		keep = self.registry(MachineConnections);
	const defaults = self.get(DefaultsStore, {});
	const trackWorktree = (receipt: Static<typeof Receipt>, ctx: Context) =>
		self.tx(async (tx) => {
			tx.put(ledger, { ...receipt, owner: "" as SessionId, created: epochNow() });
			return null;
		}, ctx);
	// Only claim after a successful make or move, in its own write. Ordinary
	// folders and "Share folder" don't issue receipts or transfer ownership.
	const claim = async (tx: Tx, owner: SessionId, person: PersonId, location: Location) => {
		const row = await tx.get(ledger, location);
		if (row && !row.owner && row.person === person && epochNow() - row.created < TTL)
			tx.update(ledger, location, { owner });
	};
	async function unused(row: Entry, ctx: Context) {
		const { machine, owner, root } = row;
		const inside = (folder: string) => pathBelow(root, folder) !== undefined;
		// Fail closed rather than assuming that a partial page covers every user.
		const a = await agents.page(
			query(Agents)
				.where((r) => eq(r.machine, machine))
				.orderBy((r) => r.machine)
				.orderBy((r) => r.session),
			1000,
			ctx,
		);
		if (a.next !== undefined || a.items.some((r) => r.session !== owner && r.location && inside(r.location.folder)))
			return false;
		const s = await settings.page(
			query(Settings)
				.where((r) => eq(r.machine, machine))
				.orderBy((r) => r.machine)
				.orderBy((r) => r.session),
			1000,
			ctx,
		);
		if (
			s.next !== undefined ||
			s.items.some(
				(r) => r.session !== owner && r.location.kind === "set" && r.location.value && inside(r.location.value.folder),
			)
		)
			return false;
		for await (const batch of pages(defaults.names.byMachine, { things: [machine] }, ctx)) {
			for (const { sessionDefaults } of batch) {
				const loc = (await defaults.defaults.ofSessionDefaults.page({ sessionDefaults }, 1, ctx)).items[0]?.location;
				if (loc?.kind === "folder" && inside(loc.location.folder)) return false;
			}
		}
		const state = await things.archivedOf({ workspaces: [owner] }, ctx);
		if (!state.length)
			return !(
				await agents.page(
					query(Agents)
						.where((r) => eq(r.session, owner))
						.orderBy((r) => r.session),
					1,
					ctx,
				)
			).items.length;
		return false;
	}
	async function cleanup(row: Entry, ctx: Context, approved?: string) {
		const { root, machine, workspace, person } = row;
		const caller = { kind: "person" as const, person };
		// After a move the original session has gone. Re-check the creator's Use
		// in the live parent, never open a machine via the deleted session.
		const scope = workspace === row.owner ? row.parent : workspace;
		if (!scope || !machineAvailable(caller, await machineAnswer(things, scope, machine, caller, ctx))) return;
		const at = await reachMachine(things, keep.value, scope, machine, ctx);
		if (!at) return;
		const dir = await placedFolder(at.env, root, ctx);
		if (!dir.ok || dir.value !== root) return;
		return cleanCheckout(runner(at, dir.value, ctx), row, () => unused(row, ctx), approved);
	}
	// Never persist authorization to force. A restart or expired prompt keeps the checkout.
	const deciding = new Set<string>();
	const asks = new Map<string, { row: Entry; snapshot: string; until: number; prompt: Static<typeof CleanupPrompt> }>();
	const pending = self.writable<(Static<typeof CleanupPrompt> & { person: PersonId })[]>([]);
	const publish = () => pending.set([...asks.values()].map(({ row, prompt }) => ({ ...prompt, person: row.person })));
	const decide = async (
		{ person, id, force }: { person: PersonId; id: string; force: boolean },
		ctx: Context,
	): Promise<null> => {
		const ask = asks.get(id);
		if (!ask || ask.row.person !== person || deciding.has(id)) return null;
		deciding.add(id);
		try {
			if (
				force &&
				(epochNow() >= ask.until || things.restoring.value || (await cleanup(ask.row, ctx, ask.snapshot)) !== true)
			) {
				throw invalid("args", "Worktree changed", {
					message: messages.message("errorText", "The worktree changed or is in use. It was kept."),
				});
			}
			asks.delete(id);
			publish();
			return null;
		} finally {
			deciding.delete(id);
		}
	};
	const forget = async (row: Entry, ctx: Context) =>
		self.tx(async (tx) => {
			const key = { machine: row.machine, folder: row.folder };
			if ((await tx.get(ledger, key))?.token === row.token) tx.delete(ledger, key);
			return null;
		}, ctx);
	// archivedOf returns both live and archived workspaces. Only missing owners qualify.
	// Reconcile only durable receipts, never scan a filesystem for names to delete.
	async function sweep(ctx: Context) {
		for (const [id, ask] of asks)
			if (epochNow() >= ask.until && !deciding.has(id)) {
				asks.delete(id);
				publish();
			}
		let after: string | undefined;
		do {
			const page = await ledger.page(
				query(Ledger)
					.orderBy((r) => r.machine)
					.orderBy((r) => r.folder),
				100,
				ctx,
				{ after },
			);
			after = page.next;
			const owners = page.items.map((r) => r.owner).filter(Boolean);
			const existing = new Set(
				owners.length ? (await things.archivedOf({ workspaces: owners }, ctx)).map((r) => r.workspace) : [],
			);
			for (const row of page.items) {
				if (!row.owner) {
					if (epochNow() - row.created >= TTL) await forget(row, ctx);
					continue;
				}
				if (existing.has(row.owner)) continue;
				// A permanent deletion cuts the workspace first. Wait for runner removal.
				const state = await things.archivedOf({ workspaces: [row.owner] }, ctx);
				if (
					state.length ||
					(
						await agents.page(
							query(Agents)
								.where((r) => eq(r.session, row.owner))
								.orderBy((r) => r.session),
							1,
							ctx,
						)
					).items.length
				)
					continue;
				try {
					const result = await cleanup(row, ctx);
					if (result && typeof result === "object" && asks.size < 50) {
						const id = crypto.randomUUID();
						asks.set(id, {
							row,
							until: epochNow() + TTL,
							snapshot: result.snapshot,
							prompt: { id, root: row.root, branch: row.branch, changes: result.changes, ignored: result.ignored },
						});
						publish();
					}
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					reportError("sessions: keeping worktree", error, ctx);
				}
				// Don't unexpectedly delete a protected checkout later when it becomes clean.
				await forget(row, ctx);
			}
		} while (after);
	}
	// No recurring reads for installations without managed worktrees.
	const first = self.query(
		ledger,
		query(Ledger)
			.orderBy((r) => r.machine)
			.orderBy((r) => r.folder),
		1,
	);
	self.onLive(async (ctx) => {
		while (!ctx.abortSignal?.aborted) {
			await sleep(4000, ctx);
			try {
				if ((first.value.length || asks.size) && !things.restoring.value) await sweep(ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("sessions: worktree cleanup", error, ctx);
			}
		}
	});
	return { agents, settings, claim, trackWorktree, pending, decide };
}
