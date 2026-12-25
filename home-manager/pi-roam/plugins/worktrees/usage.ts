import {
	ArchivedList,
	type Context,
	type Host,
	type PiRoamPrincipal,
	SelectionList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { PlaceFoldersSource } from "@earendil-works/pi-roam/v1/server/files";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { worktreesPlugin as worktrees } from "./plugin.ts";

export const liveSessions = worktrees.selection("sessions", { kinds: [SessionWorkspace], depth: "here", sort: [] });

// The archive only admits people/agents. Never ask as another person. Live
// sessions are enumerated on the server; only usage booleans leave this facet.
export async function usage(
	host: Host<PiRoamPrincipal>,
	principal: PiRoamPrincipal,
	workspace: WorkspaceId,
	machine: MachineId,
	source: PlaceFoldersSource | undefined,
	context: Context,
) {
	if (!source) throw Error("Session folders unavailable");
	const ids = new Set<WorkspaceId>();
	const screen = crypto.randomUUID();
	await host.root(
		async (ctx) => {
			const archive = await ctx.get(ArchivedList, { workspace, screen });
			const watch = await archive.list.watch(ctx);
			try {
				watch.start(async () => {});
				while (archive.list.value.moreAfter) await archive.more(ctx);
				for (const row of archive.list.value.rows)
					if (row.parent === workspace && row.kind === SessionWorkspace.name) ids.add(row.workspace);
			} finally {
				await watch.stop();
			}
		},
		context,
		{ principal },
	);
	return host.root(async (ctx) => {
		const live = await ctx.get(SelectionList, { workspace, screen, selection: liveSessions.name });
		const watch = await live.list.watch(ctx);
		try {
			watch.start(async () => {});
			while (live.list.value.moreAfter) await live.more(ctx);
			for (const row of live.list.value.rows) if (row.parent === workspace) ids.add(row.row as WorkspaceId);
		} finally {
			await watch.stop();
		}
		// Read the registered source directly. The Files aggregate deliberately
		// treats a failed source as empty, which is unsafe for a deletion check.
		const folders = new Set<string>();
		for (const session of ids) {
			const ref = await ctx.get(source, { workspace: session, machine });
			try {
				const held = await ref.folders.watch(ctx);
				try {
					for (const folder of ref.folders.value) folders.add(folder);
				} finally {
					await held.stop();
				}
			} finally {
				ref.release();
			}
		}
		return [...folders];
	}, context);
}
