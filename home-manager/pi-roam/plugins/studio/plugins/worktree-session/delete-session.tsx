import { Button } from "@earendil-works/elanor-react";
import { sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckRow,
	ErrorLine,
	RowList,
	RowNote,
	ValueRow,
	useAction,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import { type Impact, Worktrees } from "./contract.ts";
import styles from "./worktrees.module.css";

const info = ["info"] as const;
const none = [] as const;
type DeleteSessionProps = {
	project: WorkspaceId;
	session: WorkspaceId;
	close: () => void;
	onRemoved?: (() => void) | undefined;
};

export function DeleteSession(props: DeleteSessionProps & { archived?: boolean }) {
	// Never infer a checkout from an archived session's parent.
	return props.archived ? <DeleteForm {...props} archived /> : <LiveSession {...props} />;
}

function LiveSession(props: DeleteSessionProps) {
	const where = useConversationLocation(sessionOf(props.session), undefined);
	return (
		<DeleteForm {...props} chosen={where.kind === "ready" ? where.chosen : null} locating={where.kind === "loading"} />
	);
}

function DeleteForm({
	onRemoved,
	project,
	session,
	close,
	chosen,
	locating,
	archived,
}: DeleteSessionProps & {
	chosen?: Location | null | undefined;
	locating?: boolean;
	archived?: boolean;
}) {
	const parent = useWorkspace(project, info);
	const here = parent.kind === "ready" ? parent.held : undefined;
	const move = here?.can.move;
	// Keep the project-scoped Git hold while the session disappears during Delete.
	const [deleting, setDeleting] = useState<Location>();
	const location = archived ? null : (deleting ?? chosen);
	const machine = location?.machine;
	const folder = location?.folder;
	const git = useHeld(
		Worktrees,
		machine && here?.data.info.kind === Project.name && move ? { workspace: project, machine } : undefined,
		none,
	);
	const api = git.kind === "ready" ? git.held.plain : undefined;
	const { overlap } = useAction();
	const action = useAction();
	const [revision, refresh] = useState(0);
	const [review, setReview] = useState<{ key: string; impact?: Impact; error?: string }>();
	const key = JSON.stringify([session, machine, folder, revision]);
	const [tree, setTree] = useState(false);
	const [branch, setBranch] = useState(false);
	const [partial, report] = useState<string>();
	useEffect(() => {
		let live = true;
		setTree(false);
		setBranch(false);
		setReview(undefined);
		if (api && folder)
			void overlap((ctx) => api.impact({ session, folder }, ctx)).then((answer) => {
				if (live) setReview(answer.kind === "done" ? { key, impact: answer.value } : { key, error: answer.error });
			});
		return () => {
			live = false;
		};
	}, [api, key, overlap, session, folder]);
	const result = api && review?.key === key ? review : undefined;
	const data = result?.impact;
	const removeTree = tree && data && !data.inUse;
	const removeBranch = removeTree && branch && data.mergedInto;
	const label = tree ? "Delete" : "Delete session only";
	const disabled = !move || action.pending || (tree && !removeTree) || (branch && !removeBranch);
	async function submit() {
		if (disabled || !move) return;
		const answer = await action.run(async (ctx) => {
			if (!tree) {
				await move.removeWorkspace({ workspace: session }, ctx);
				return null;
			}
			if (!api || !location || !data || !removeTree) throw Error("Review the worktree again.");
			setDeleting(location);
			return api.deleteWithTree(
				{
					session,
					folder: location.folder,
					main: data.main,
					target: data.target,
					...(removeBranch ? { deleteMergedInto: removeBranch } : {}),
				},
				ctx,
			);
		});
		if (answer.kind === "done") {
			onRemoved?.();
			if (answer.value) report(answer.value);
			else close();
		}
		if (answer.kind === "failed") {
			setDeleting(undefined);
			refresh((n) => n + 1);
		}
	}
	if (partial)
		return (
			<>
				<ErrorLine text={partial} />
				<Button hierarchy="secondary" onClick={close}>
					Close
				</Button>
			</>
		);
	if (!move)
		return <RowNote>{parent.kind === "loading" ? "Loading…" : "Session deletion permission required."}</RowNote>;
	const loading =
		locating || (folder && here.data.info.kind === Project.name && (git.kind === "loading" || (api && !result)));
	return (
		<div className={styles.panel} data-delete-session="" data-delete-target={session}>
			<fieldset disabled={action.pending} aria-busy={action.pending}>
				<RowNote>This session and its history will be permanently deleted.</RowNote>
				{folder && !data && (
					<RowList>
						<ValueRow label="Folder" value={folder} />
					</RowList>
				)}
				{data ? (
					<>
						<RowList>
							<CheckRow
								label="Remove worktree"
								description={data.target.root}
								data={{ "data-delete-tree": "" }}
								checked={tree}
								disabled={data.inUse}
								onChange={(on) => {
									setTree(on);
									setBranch(false);
								}}
							/>
							<CheckRow
								label="Delete local branch"
								data={{ "data-delete-branch": "" }}
								checked={branch}
								disabled={!removeTree || !data.mergedInto}
								onChange={setBranch}
								description={
									data.inUse
										? `${data.target.branch} · Worktree in use`
										: data.mergedInto
											? `${data.target.branch} → ${data.mergedInto} (merged)`
											: `${data.target.branch} · Merge not verified. Branch will be kept.`
								}
							/>
						</RowList>
						{data.inUse && (
							<div className={styles.warning} role="alert">
								Another session or archive uses this worktree.
								{data.sessions.length > 0 && <div>Session · {data.sessions.join(", ")}</div>}
								{data.archives.length > 0 && <div>Archived · {data.archives.join(", ")}</div>}
							</div>
						)}
						{removeTree && (
							<div className={styles.warning} role="alert" data-discard-warning="">
								Removing this worktree permanently discards all uncommitted changes, untracked files and ignored files.
							</div>
						)}
					</>
				) : archived ? (
					<RowNote>Archived session only. Worktrees and branches will be kept.</RowNote>
				) : loading ? (
					<RowNote>Checking worktree…</RowNote>
				) : (
					<RowNote>{result?.error ?? "Worktree unavailable or not verified."} Only the session can be deleted.</RowNote>
				)}
				{api && (
					<Button hierarchy="tertiary" density="compact" onClick={() => refresh((n) => n + 1)}>
						Recheck worktree
					</Button>
				)}
				<ErrorLine text={action.error} />
				<div className={styles.actions}>
					<Button hierarchy="tertiary" data-delete-cancel="" onClick={close}>
						Cancel
					</Button>
					<Button hierarchy="primary" data-delete-confirm="" semantic="negative" disabled={disabled} onClick={submit}>
						{action.pending ? "Deleting…" : label}
					</Button>
				</div>
			</fieldset>
		</div>
	);
}
