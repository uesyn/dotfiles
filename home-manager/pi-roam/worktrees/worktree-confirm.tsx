import { ConfirmSheet, useHeld, useAction } from "@earendil-works/pi-roam/v1/web";
import { WorktreeCleanup } from "./worktrees.ts";
const READ = ["pending"] as const;

// A page hold survives the disappearance of the deleted session and the rail row.
export function CleanupHold() {
	const hold = useHeld(WorktreeCleanup, {}, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const prompt = held?.data.pending[0];
	if (!held || !prompt) return null;
	const { id, root, branch, ignored, changes } = prompt;
	const reason =
		changes && ignored ? "uncommitted changes and ignored files" : ignored ? "ignored files" : "uncommitted changes";
	return (
		<ConfirmSheet
			key={id}
			data={{ "data-worktree-cleanup": "" }}
			title={`Force remove ${branch}?`}
			act="Force remove"
			text={
				<>
					This worktree contains {reason}.<br />
					<bdi dir="ltr" style={{ overflowWrap: "anywhere" }}>
						{root}
					</bdi>
					<br />
					Removing it permanently discards these files. The Git branch stays. Cancel keeps the folder. Neither choice
					restores the session.
				</>
			}
			onConfirm={(ctx) => held.plain.decide({ id, force: true }, ctx)}
			onClose={() => void overlap((ctx) => held.plain.decide({ id, force: false }, ctx))}
		/>
	);
}
