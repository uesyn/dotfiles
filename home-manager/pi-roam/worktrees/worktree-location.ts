import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { useConversationLocation } from "./conversation-location.ts";
import { type Plan, Worktrees } from "./worktrees.ts";

// Only sessions opt in: never expose a checkout action on a backup or settings picker.
export type WorktreeChoice = "move" | ((source: Location, plan: Plan) => void);
export type WorktreePlan = Plan;
const NONE = [] as const;
export function useGit(workspace: WorkspaceId, location: Location | null | undefined) {
	const machine = location?.machine;
	const hold = useHeld(Worktrees, machine ? { workspace, machine } : undefined, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	return { api: held?.plain, action };
}

function useBranch(workspace: WorkspaceId, location: Location | null | undefined) {
	const {
		api,
		action: { overlap },
	} = useGit(workspace, location);
	const folder = location?.folder;
	const [name, setName] = useState("");
	useEffect(() => {
		setName("");
		if (!api || !folder) return;
		let sequence = 0;
		const refresh = () => {
			const own = ++sequence;
			void overlap((ctx) => api.branch({ folder }, ctx)).then((result) => {
				if (own === sequence) setName(result.kind === "done" ? result.value : "");
			});
		};
		refresh();
		window.addEventListener("focus", refresh);
		return () => {
			sequence++;
			window.removeEventListener("focus", refresh);
		};
	}, [api, folder, overlap]);
	return { api, name };
}
export function useSessionBranch(session: SessionId) {
	const where = useConversationLocation(session, undefined);
	return useBranch(session, where.kind === "ready" ? where.chosen : null).name;
}
export function useStartWorktree(
	workspace: WorkspaceId,
	location: Location | null | undefined,
	plan: Plan | undefined,
) {
	const { api, name } = useBranch(workspace, location);
	const busy = useRef(false);
	return {
		label: plan ? `${plan.branch} · ${plan.mode === "share" ? "Shared" : "New worktree"}` : name,
		prepare: !plan
			? undefined
			: async (ctx: Context): Promise<Location> => {
					if (!api || !location) throw Error("Worktree unavailable. Choose a location again.");
					if (busy.current) throw Error("Already preparing a worktree.");
					busy.current = true;
					try {
						return { machine: location.machine, folder: await api.prepare({ folder: location.folder, plan }, ctx) };
					} finally {
						busy.current = false;
					}
				},
	};
}
