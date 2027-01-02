import { Button } from "@earendil-works/elanor-react";
import { type EpochMs, type MessageData, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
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
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Archive, type Impact, Worktrees } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./worktrees.module.css";

const info = ["info"] as const;
const none = [] as const;
type DeleteSessionProps = {
	archivedAt?: EpochMs;
	project: WorkspaceId;
	session: WorkspaceId;
	close: () => void;
	onRemoved?: (() => void) | undefined;
};

export function DeleteSession(props: DeleteSessionProps) {
	return props.archivedAt === undefined ? <LiveSession {...props} /> : <DeleteForm {...props} />;
}

function LiveSession(props: DeleteSessionProps) {
	const where = useConversationLocation(sessionOf(props.session), undefined);
	return (
		<DeleteForm {...props} chosen={where.kind === "ready" ? where.chosen : null} locating={where.kind === "loading"} />
	);
}

function DeleteForm({
	archivedAt,
	onRemoved,
	project,
	session,
	close,
	chosen,
	locating,
}: DeleteSessionProps & {
	chosen?: Location | null | undefined;
	locating?: boolean;
}) {
	const { t } = useMessages(messages);
	const parent = useWorkspace(project, info);
	const here = parent.kind === "ready" ? parent.held : undefined;
	const move = here?.can.move;
	// Keep the project-scoped Git hold while the session disappears during Delete.
	const [deleting, setDeleting] = useState<Location>();
	const [revision, refresh] = useState(0);
	const { overlap } = useAction();
	const archived = useHeld(Archive, archivedAt === undefined || !move ? undefined : { workspace: project }, none);
	const archive = archived.kind === "ready" ? archived.held.plain : undefined;
	const [saved, setSaved] = useState<Location | null>();
	useEffect(() => {
		if (!archive || archivedAt === undefined) return;
		let live = true;
		setSaved(undefined);
		void overlap((ctx) => archive.location({ session, archivedAt }, ctx)).then((answer) => {
			if (live) setSaved(answer.kind === "done" ? answer.value : null);
		});
		return () => {
			live = false;
		};
	}, [archive, archivedAt, session, revision, overlap]);
	const location = deleting ?? (archivedAt === undefined ? chosen : saved);
	const machine = location?.machine;
	const folder = location?.folder;
	const git = useHeld(
		Worktrees,
		machine && here?.data.info.kind === Project.name && move ? { workspace: project, machine } : undefined,
		none,
	);
	const api = git.kind === "ready" ? git.held.plain : undefined;
	const action = useAction();
	const [review, setReview] = useState<{ key: string; impact?: Impact; error?: string }>();
	const key = JSON.stringify([session, machine, folder, revision]);
	const [tree, setTree] = useState(false);
	const [branch, setBranch] = useState(false);
	const [partial, report] = useState<MessageData>();
	// Back may dismiss the sheet while deletion is in flight. Let server cleanup
	// finish, but don't close or navigate from a previous opening.
	const open = useRef(false);
	useLayoutEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	useEffect(() => {
		let live = true;
		setTree(false);
		setBranch(false);
		setReview(undefined);
		if (api && folder)
			void overlap((ctx) => api.impact({ session, folder, archivedAt }, ctx)).then((answer) => {
				if (live) setReview(answer.kind === "done" ? { key, impact: answer.value } : { key, error: answer.error });
			});
		return () => {
			live = false;
		};
	}, [api, key, overlap, session, folder, archivedAt]);
	const result = api && review?.key === key ? review : undefined;
	const data = result?.impact;
	const removeTree = tree && data && !data.inUse;
	const removeBranch = removeTree && branch && data.mergedInto;
	const label = tree ? t("remove") : t("sessionOnly");
	const disabled =
		!move || (archivedAt !== undefined && !archive) || action.pending || (tree && !removeTree) || (branch && !removeBranch);
	async function submit() {
		if (disabled || !move) return;
		const answer = await action.run(async (ctx) => {
			if (!tree) {
				if (archivedAt !== undefined && archive) return archive.remove({ session, archivedAt }, ctx);
				await move.removeWorkspace({ workspace: session }, ctx);
				return null;
			}
			if (!api || !location || !data || !removeTree) throw Error(t("review"));
			setDeleting(location);
			return api.deleteWithTree(
				{
					session,
					archivedAt,
					folder: location.folder,
					main: data.main,
					target: data.target,
					...(removeBranch ? { deleteMergedInto: removeBranch } : {}),
				},
				ctx,
			);
		});
		if (!open.current) return;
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
				<ErrorLine text={t("partial", t.render(partial))} />
				<Button hierarchy="secondary" onClick={close}>
					{t("close")}
				</Button>
			</>
		);
	if (!move)
		return <RowNote>{parent.kind === "loading" ? t("loading") : t("permission")}</RowNote>;
	const loading =
		locating ||
		(archivedAt !== undefined && archived.kind === "loading") ||
		(archive && saved === undefined) ||
		(folder && here.data.info.kind === Project.name && (git.kind === "loading" || (api && !result)));
	return (
		<div className={styles.panel} data-delete-session="" data-delete-target={session}>
			<fieldset disabled={action.pending} aria-busy={action.pending}>
				<RowNote>{t("permanent")}</RowNote>
				{folder && !data && (
					<RowList>
						<ValueRow label={t("folder")} value={folder} />
					</RowList>
				)}
				{data ? (
					<>
						<RowList>
							<CheckRow
								label={t("removeTree")}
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
								label={t("deleteBranch")}
								data={{ "data-delete-branch": "" }}
								checked={branch}
								disabled={!removeTree || !data.mergedInto}
								onChange={setBranch}
								description={
									data.inUse
										? t("busy", data.target.branch)
										: data.mergedInto
											? t("merged", data.target.branch, data.mergedInto)
											: t("unverified", data.target.branch)
								}
							/>
						</RowList>
						{data.inUse && (
							<div className={styles.warning} role="alert">
								{t("shared")}
								{data.sessions.length > 0 && <div>{t("sessions", data.sessions.join(", "))}</div>}
								{data.archives.length > 0 && <div>{t("archives", data.archives.join(", "))}</div>}
							</div>
						)}
						<div aria-live="polite">
							<RowNote>{removeBranch ? t("removeAll") : removeTree ? t("keepBranch") : t("keepGit")}</RowNote>
						</div>
						{removeTree && archivedAt === undefined && (
							<div className={styles.warning} role="alert" data-discard-warning="">
								{t("discard")}
							</div>
						)}
					</>
				) : loading ? (
					<RowNote>{t("checking")}</RowNote>
				) : (
					<RowNote>{result?.error ?? t("unconfirmed")} {t("onlySession")}</RowNote>
				)}
				{(api || archive) && (
					<Button hierarchy="tertiary" density="compact" onClick={() => refresh((n) => n + 1)}>
						{t("recheck")}
					</Button>
				)}
				{archived.kind === "failed" && <ErrorLine text={archived.error} />}
				<ErrorLine text={action.error} />
				<div className={styles.actions}>
					<Button hierarchy="tertiary" data-delete-cancel="" onClick={close}>
						{t("cancel")}
					</Button>
					<Button hierarchy="primary" data-delete-confirm="" semantic="negative" disabled={disabled} onClick={submit}>
						{action.pending ? t("deleting") : label}
					</Button>
				</div>
			</fieldset>
		</div>
	);
}
