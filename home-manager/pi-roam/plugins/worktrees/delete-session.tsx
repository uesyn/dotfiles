import { Button } from "@earendil-works/elanor-react";
import { sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckRow,
	ErrorLine,
	InputRow,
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
type Props = { project: WorkspaceId; session: WorkspaceId; close: () => void };

export function DeleteSession({ project, session, close }: Props) {
	const parent = useWorkspace(project, info);
	const where = useConversationLocation(sessionOf(session), undefined);
	const here = parent.kind === "ready" ? parent.held : undefined;
	const move = here?.can.move;
	// Keep the project-scoped Git hold while the session disappears during Delete.
	const [deleting, setDeleting] = useState<Location>();
	const location = deleting ?? (where.kind === "ready" ? where.chosen : null);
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
	const [typed, setTyped] = useState("");
	const [partial, report] = useState<string>();
	useEffect(() => {
		let live = true;
		setTree(false);
		setBranch(false);
		setTyped("");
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
	const force = !!data?.changes.length;
	const removeTree = tree && data && !data.inUse;
	const removeBranch = removeTree && branch && data.mergedInto;
	const label = !tree
		? "Delete session only"
		: branch
			? "Delete session, worktree & branch"
			: "Delete session & worktree";
	const disabled =
		!move ||
		action.pending ||
		(tree && (!removeTree || (force && typed !== data?.target.branch))) ||
		(branch && !removeBranch);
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
					snapshot: data.snapshot,
					...(force ? { discard: typed } : {}),
					...(removeBranch ? { deleteMergedInto: removeBranch } : {}),
				},
				ctx,
			);
		});
		if (answer.kind === "done") {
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
		where.kind === "loading" ||
		(folder && here.data.info.kind === Project.name && (git.kind === "loading" || (api && !result)));
	return (
		<div className={styles.panel} data-delete-session="">
			<fieldset disabled={action.pending} aria-busy={action.pending}>
				<RowNote>This permanently deletes this session and its history. Other sessions are not deleted.</RowNote>
				{folder && (
					<RowList>
						{folder !== data?.target.root && <ValueRow label="Folder" value={folder} />}
						{data && <ValueRow label="Branch" value={data.target.branch} />}
					</RowList>
				)}
				{data ? (
					<>
						<RowList>
							<CheckRow
								label="Remove worktree"
								data={{ "data-delete-tree": "" }}
								checked={tree}
								disabled={data.inUse}
								description={data.target.root}
								onChange={(on) => {
									setTree(on);
									setBranch(false);
									setTyped("");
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
										? "Worktree in use"
										: data.mergedInto
											? `Merged into ${data.mergedInto}`
											: "No verified merge into the recorded base. Branch will be kept."
								}
							/>
						</RowList>
						{data.inUse ? (
							<div className={styles.warning} role="alert">
								Another session or archive references this worktree. The folder and branch will be kept.
								{data.sessions.length > 0 && <div>Session · {data.sessions.join(", ")}</div>}
								{data.archives.length > 0 && <div>Archived · {data.archives.join(", ")}</div>}
							</div>
						) : (
							<RowNote>
								No other sessions or visible archives found here. Stop external editors and shells first.
							</RowNote>
						)}
						{force && (
							<div className={styles.warning} role="alert">
								<b>
									{data.changes.length} uncommitted, untracked or ignored{" "}
									{data.changes.length === 1 ? "entry" : "entries"}
								</b>
								<div>
									Removing this entire worktree discards these files and changes, even if you keep the branch.
								</div>
								<pre className={styles.files}>{data.changes.join("\n")}</pre>
							</div>
						)}
						{force && tree && (
							<RowList>
								<InputRow
									label="Type branch to discard changes"
									data={{ "data-discard": "" }}
									value={typed}
									placeholder={data.target.branch}
									onChange={setTyped}
								/>
							</RowList>
						)}
					</>
				) : loading ? (
					<RowNote>Checking worktree…</RowNote>
				) : (
					<RowNote>
						{result?.error ?? "Worktree unavailable or not verified."} Only the session can be deleted.
					</RowNote>
				)}
				{api && (
					<Button hierarchy="tertiary" density="compact" onClick={() => refresh((n) => n + 1)}>
						Recheck worktree
					</Button>
				)}
				<ErrorLine text={action.error} />
				<div className={styles.actions}>
					<Button hierarchy="tertiary" onClick={close}>
						Cancel
					</Button>
					<Button hierarchy="primary" semantic="negative" disabled={disabled} onClick={submit}>
						{action.pending ? "Deleting…" : tree && force ? `Force ${label.toLowerCase()}` : label}
					</Button>
				</div>
			</fieldset>
		</div>
	);
}
