import { Button, IconButton, SegmentedControl } from "@earendil-works/elanor-react";
import { type Context, defineFacet, type SessionId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArrowBackIcon,
	CallSplitIcon,
	command,
	CheckIcon,
	CheckRow,
	DeleteIcon,
	ErrorLine,
	FolderIcon,
	InputRow,
	PickRow,
	RefreshIcon,
	RowList,
	RowNote,
	TextRow,
	ValueRow,
	pageHold,
	plugin,
	RowSheet,
	useAction,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import {
	LocationPicker,
	useConversationLocation,
	useNearestDefaults,
	useSessionAgent,
} from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { messages, type Repository, type Target, Worktrees } from "./contract.ts";
import { DeleteSession } from "./delete-session.tsx";
import { NewSession, startCommand } from "./new-session.tsx";
import styles from "./worktrees.module.css";

const token = plugin("local.worktrees").sidePart<undefined>("worktrees");
const title = messages.message("title");
const info = ["info"] as const;
const none = [] as const;

type Start = { project: WorkspaceId; open: (id: WorkspaceId) => void };
type Sheet = (Start & { create: boolean }) | { session: WorkspaceId; project: WorkspaceId; name: string };
type Pick = (location: Location, context: Context) => Promise<void>;

type SheetChannel = { show: ((start: Sheet) => void) | undefined };
function Sheets({ channel }: { channel: SheetChannel }) {
	const [start, set] = useState<Sheet>();
	useEffect(() => {
		channel.show = set;
		return () => {
			channel.show = undefined;
		};
	}, [channel]);
	if (!start) return null;
	if ("session" in start)
		return (
			<RowSheet Icon={DeleteIcon} title="Delete session" line={start.name} onClose={() => set(undefined)}>
				{({ close }) => (
					<DeleteSession key={start.session} project={start.project} session={start.session} close={close} />
				)}
			</RowSheet>
		);
	return (
		<RowSheet
			Icon={CallSplitIcon}
			title={start.create ? "New session with worktree" : "Worktrees"}
			line={null}
			onClose={() => set(undefined)}
		>
			{({ close }) => {
				const open = (id: WorkspaceId) => {
					close();
					start.open(id);
				};
				return start.create ? (
					<NewSession place={start.project} onStarted={open} />
				) : (
					<StartSession project={start.project} open={open} />
				);
			}}
		</RowSheet>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, startCommand);
	// A rail menu is unmounted after its action. Keep the sheet in the page.
	const channel: SheetChannel = { show: undefined };
	pageHold(self, () => <Sheets channel={channel} />);
	self.contribute(CodingRailActions, [
		{
			id: "local.worktrees.delete-session",
			order: 80,
			title: messages.message("deleteSession"),
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" &&
				row.workspaceKind === SessionWorkspace.name &&
				row.presence.kind === "present" &&
				row.path.length > 1,
			async run(row) {
				const project = row.path.at(-2);
				if (project)
					requestAnimationFrame(() => channel.show?.({ project, session: row.workspace, name: row.name }));
			},
		},
		...[true, false].map((create): RailAction => ({
			id: create ? "local.worktrees.new-session" : "local.worktrees.open",
			order: create ? 21 : 22,
			title: create ? messages.message("newSession") : title,
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
			async run(row, _ctx, links) {
				// Let the rail menu finish closing before opening another sheet on phones.
				requestAnimationFrame(() =>
					channel.show?.({
						create,
						project: row.workspace,
						open: (workspace) => links.open({ kind: "workspace", workspace }),
					}),
				);
			},
		})),
	]);
	self.contribute(SessionParts, [sidePart({ token, title, icon: CallSplitIcon, component: SessionPane })]);
});

function StartSession({ project, open }: Start) {
	const held = useWorkspace(project, info);
	if (held.kind === "loading") return null;
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	if (!make) return <p>Project editing access required.</p>;
	return (
		<Picker
			project={project}
			pick={async (location, ctx) => {
				const { workspace } = await make.makeWorkspace(
					{
						kind: SessionWorkspace.name,
						name: "New session",
						input: { location: { kind: "folder", location }, nameFromFirstMessage: true },
					},
					ctx,
				);
				if (!ctx.abortSignal?.aborted) open(workspace);
			}}
		/>
	);
}

function SessionPane({ session, conversation }: SidePartProps<undefined>) {
	const here = useWorkspace(session, info);
	const parent = here.kind === "ready" ? (here.held.data.info.parent ?? undefined) : undefined;
	const place = useWorkspace(parent, info);
	const where = useConversationLocation(session, conversation);
	const agent = useSessionAgent(session, none);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	if ([here, place, where, agent].some((hold) => hold.kind === "loading") && (parent || here.kind === "loading"))
		return null;
	if (!parent || place.kind !== "ready" || place.held.data.info.kind !== Project.name)
		return <p>Open a session in a Coding project.</p>;
	if (!configure || where.kind !== "ready") return <p>Session configuration access required.</p>;
	return (
		<Picker
			key={`${parent}:${where.key}`}
			project={parent}
			session={session}
			current={where.chosen}
			pick={async (location, ctx) => {
				await configure.moveLocation({ conversation: where.key, location }, ctx);
			}}
		/>
	);
}

type Props = { project: WorkspaceId; session?: SessionId; current?: Location | null; pick: Pick };
function Picker(props: Props) {
	const { project, current } = props;
	const defaults = useNearestDefaults(project);
	const machines = useMachines(project);
	const [picked, choose] = useState<Location>();
	const preset = defaults.kind === "ready" ? defaults.defaults?.location : null;
	const home = preset?.kind === "folder" ? preset.location : null;
	// A session moved to another machine must not silently fall back to the
	// project's machine on the next visit. Never translate paths between them.
	const location = picked ?? (current && current.machine !== home?.machine ? current : home);
	const available =
		machines.kind === "ready" &&
		machines.rows.some((m) => m.machine === location?.machine && m.status === "ready" && m.access === "use");
	return (
		<div className={styles.panel} data-worktrees="" data-pane={props.session ? "" : undefined}>
			<LocationPicker workspace={project} value={location} look="pill" onChange={choose} />
			{available && location ? (
				<List key={`${location.machine}:${location.folder}`} {...props} location={location} />
			) : (
				<RowNote>Choose a Git folder on an available machine with Use access.</RowNote>
			)}
		</div>
	);
}

type Row = Repository["rows"][number];
type Screen =
	| { kind: "list" | "new" | "existing" }
	| { kind: "cleanup" }
	| { kind: "select"; row: Row }
	| { kind: "remove"; row: Row };

function removable(row: Row, source: string) {
	return !row.main && !row.inUse && !row.locked && !row.dirty && !!row.branch && row.root !== source;
}
function retention(row: Row) {
	return row.mergedInto ? `Merged into ${row.mergedInto}` : "Keep branch · merge not verified";
}
function List({ project, location, session, current, pick }: Props & { location: Location }) {
	const { machine, folder } = location;
	const hold = useHeld(Worktrees, { workspace: project, machine }, none);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const { run, pending, error, overlap } = useAction(held);
	const [snapshot, setSnapshot] = useState<{ revision: number; repo: Repository }>();
	const [revision, refresh] = useState(0);
	const repo = snapshot?.revision === revision ? snapshot.repo : undefined;
	const [screen, set] = useState<Screen>({ kind: "list" });
	const [branch, name] = useState("");
	const [base, from] = useState("");
	const [confirmed, confirm] = useState(false);
	const [chosen, choose] = useState<Set<string>>(new Set());
	const [deleteBranches, setDeleteBranches] = useState(false);
	const [notice, tell] = useState("");
	useEffect(() => {
		if (!api) return;
		let live = true;
		setSnapshot(undefined);
		// A refreshed snapshot must never inherit consent to delete an earlier selection.
		choose(new Set());
		confirm(false);
		setDeleteBranches(false);
		void overlap((ctx) => api.inspect({ folder }, ctx)).then((answer) => {
			if (live && answer.kind === "done") setSnapshot({ revision, repo: answer.value });
		});
		return () => {
			live = false;
		};
	}, [api, folder, revision, overlap]);
	if (!api) return <RowNote>{hold.kind === "loading" ? "Loading…" : "Worktrees unavailable"}</RowNote>;
	const reset = () => {
		set({ kind: "list" });
		confirm(false);
		choose(new Set());
		setDeleteBranches(false);
		tell("");
	};
	const reload = () => {
		reset();
		refresh((n) => n + 1);
	};
	const existing = screen.kind === "existing";
	const candidates = repo?.rows.filter((row) => removable(row, repo.root)) ?? [];
	const removing = screen.kind === "remove" || screen.kind === "cleanup";
	const targets = screen.kind === "remove" ? [screen.row] : candidates.filter((row) => chosen.has(row.root));
	const merged = targets.filter((row) => row.mergedInto);
	const clean = () =>
		void run(async (ctx) => {
			if (!confirmed || !removing || !targets.length || notice) return;
			let done = 0;
			for (const row of targets) {
				const { root, branch, head } = row;
				try {
					await api.remove(
						{
							folder,
							target: { root, branch, head },
							...(deleteBranches && row.mergedInto ? { deleteMergedInto: row.mergedInto } : {}),
						},
						ctx,
					);
					done++;
				} catch (error) {
					tell(`Stopped at ${branch}. Completed ${done} of ${targets.length}. Go back to refresh.`);
					throw error;
				}
			}
			reload();
		});
	const submit = () =>
		void run(async (ctx) => {
			if (!repo || screen.kind === "list" || removing) return;
			let destination: Location["folder"];
			if ("row" in screen) {
				const { root, branch, head } = screen.row;
				const target: Target = { root, branch, head };
				destination = await api.select({ folder, target }, ctx);
			} else {
				const ref = existing ? branch : base;
				const commit = ref ? repo.branches.find((b) => b.name === ref)?.commit : repo.head;
				if (!commit) return;
				const checkout = await api.create(
					{ folder, plan: { mode: existing ? "existing" : "new", branch, base, root: repo.root, commit } },
					ctx,
				);
				destination = checkout.folder;
				tell(`Created ${destination}. If opening fails, refresh and select this checkout.`);
			}
			await pick({ machine, folder: destination }, ctx);
			reload();
		});
	const action = session ? "Move conversation" : "Start session";
	const selected = "row" in screen ? screen.row : undefined;
	const listing = screen.kind === "list";
	const available = repo?.branches.filter((b) => !b.taken) ?? [];
	const canRemove = selected && repo && removable(selected, repo.root);
	return (
		<fieldset disabled={pending} aria-busy={pending}>
			<div className={styles.bar}>
				{listing ? (
					<>
						<Button
							hierarchy="tertiary"
							density="compact"
							iconStart={<AddIcon />}
							disabled={!repo || pending}
							onClick={() => {
								name(`pi/${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(16).padStart(8, "0")}`);
								from("");
								set({ kind: "new" });
							}}
						>
							New worktree
						</Button>
						{candidates.length > 0 && (
							<Button hierarchy="tertiary" density="compact" onClick={() => set({ kind: "cleanup" })}>
								Clean up…
							</Button>
						)}
						<IconButton aria-label="Refresh" hierarchy="tertiary" density="compact" onClick={reload}>
							<RefreshIcon />
						</IconButton>
					</>
				) : (
					<Button
						hierarchy="tertiary"
						density="compact"
						iconStart={<ArrowBackIcon />}
						onClick={notice ? reload : reset}
					>
						Back
					</Button>
				)}
			</div>
			{pending && (
				<RowNote>
					<span role="status">Working…</span>
				</RowNote>
			)}
			{notice && <RowNote>{notice}</RowNote>}
			<ErrorLine text={error} />
			{repo &&
				(listing ? (
					<RowList>
						{repo.rows.map((row) => {
							const here =
								current?.machine === machine &&
								current.folder === `${row.root}/${repo.prefix}`.replace(/\/$/, "");
							const status = [
								row.locked && "Locked",
								row.dirty && "Changes or status unavailable",
								removable(row, repo.root) && retention(row),
							]
								.filter(Boolean)
								.join(" · ");
							return (
								<ValueRow
									key={row.root}
									Icon={here ? CheckIcon : row.main ? FolderIcon : CallSplitIcon}
									data={{ "data-worktree-branch": row.branch, "data-worktree-current": here ? "" : undefined }}
									label={<bdi title={row.root}>{row.branch || `Detached · ${row.head.slice(0, 8)}`}</bdi>}
									description={status || undefined}
									value={row.inUse || here ? "In use" : removable(row, repo.root) ? "Unused" : undefined}
									onChoose={here ? undefined : () => set({ kind: "select", row })}
								/>
							);
						})}
					</RowList>
				) : removing ? (
					<>
						{screen.kind === "cleanup" ? (
							<>
								<RowNote>Select unused worktrees to remove. Each is checked again before removal.</RowNote>
								<RowList>
									{candidates.map((row) => (
										<CheckRow
											key={row.root}
											label={row.branch}
											description={`${retention(row)} · ${row.root}`}
											data={{ "data-clean-root": row.root }}
											checked={chosen.has(row.root)}
											onChange={(on) => {
												const next = new Set(chosen);
												if (on) next.add(row.root);
												else next.delete(row.root);
												choose(next);
												setDeleteBranches(false);
												confirm(false);
											}}
										/>
									))}
								</RowList>
							</>
						) : (
							<RowList>
								<ValueRow
									label={screen.row.branch}
									description={retention(screen.row)}
									value={screen.row.head.slice(0, 8)}
								/>
								<TextRow whole text={screen.row.root} empty="" />
							</RowList>
						)}
						<RowNote>
							Only this project’s live sessions and visible session archives are checked. Stop other editors and
							shells first.
						</RowNote>
						<RowList>
							<CheckRow
								label="Nothing else uses these folders"
								data={{ "data-clean-confirm": "" }}
								checked={confirmed}
								disabled={!targets.length}
								onChange={confirm}
							/>
							{merged.length > 0 && (
								<CheckRow
									label={`Delete merged local branches (${merged.length})`}
									description={merged.map((row) => row.branch).join(", ")}
									checked={deleteBranches}
									data={{ "data-clean-branches": "" }}
									onChange={setDeleteBranches}
								/>
							)}
						</RowList>
						<RowNote>
							Worktrees to remove: {targets.length} · Local branches to delete:{" "}
							{deleteBranches ? merged.length : 0}. This cannot be undone.
						</RowNote>
						<div className={styles.actions}>
							<Button
								hierarchy="primary"
								semantic="negative"
								disabled={!confirmed || !targets.length || !!notice}
								onClick={clean}
							>
								{screen.kind === "cleanup"
									? "Clean up"
									: deleteBranches
										? "Remove worktree and branch"
										: "Remove worktree"}
							</Button>
						</div>
					</>
				) : selected ? (
					<>
						<RowList>
							<ValueRow
								Icon={CallSplitIcon}
								label={selected.branch || "Detached HEAD"}
								value={selected.head.slice(0, 8)}
							/>
							<TextRow whole text={selected.root} empty="" />
						</RowList>

						<RowNote>Changes are shared with other conversations using this folder.</RowNote>
						<div className={styles.actions}>
							{canRemove && (
								<Button
									hierarchy="tertiary"
									semantic="negative"
									iconStart={<DeleteIcon />}
									onClick={() => set({ kind: "remove", row: selected })}
								>
									Remove…
								</Button>
							)}
							<Button hierarchy="primary" onClick={submit}>
								{action}
							</Button>
						</div>
					</>
				) : (
					<>
						<SegmentedControl.Root<"new" | "existing">
							aria-label="Branch type"
							density="compact"
							value={[existing ? "existing" : "new"]}
							onValueChange={([kind]) => {
								if (kind && kind !== screen.kind) {
									set({ kind });
									name("");
								}
							}}
						>
							<SegmentedControl.Item value="new">New branch</SegmentedControl.Item>
							<SegmentedControl.Item value="existing">Existing branch</SegmentedControl.Item>
						</SegmentedControl.Root>
						<RowList>
							{existing ? (
								<PickRow
									label="Local branch"
									value={branch}
									onPick={available.length ? name : undefined}
									placeholder={available.length ? "Choose a branch" : "All checked out"}
									options={available.map((b) => ({ value: b.name, label: b.name }))}
								/>
							) : (
								<>
									<PickRow
										label="Start from"
										value={base || "HEAD"}
										onPick={(v) => from(v === "HEAD" ? "" : v)}
										options={[
											{ value: "HEAD", label: `HEAD · ${repo.current}` },
											...repo.branches.map((b) => ({ value: b.name, label: b.name })),
										]}
									/>
									<InputRow
										label="Branch name"
										value={branch}
										onChange={name}
										data={{ "data-worktree-name": "" }}
									/>
								</>
							)}
						</RowList>
						<RowNote>Uncommitted changes stay in the original folder.</RowNote>
						<div className={styles.actions}>
							<Button hierarchy="primary" disabled={!branch || !!notice} onClick={submit}>
								{session ? "Create and move" : "Create and start session"}
							</Button>
						</div>
					</>
				))}
		</fieldset>
	);
}
