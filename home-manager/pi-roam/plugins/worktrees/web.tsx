import { type Context, defineFacet, type SessionId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CallSplitIcon,
	pageHold,
	plugin,
	RowSheet,
	useAction,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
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
import styles from "./worktrees.module.css";

const token = plugin("local.worktrees").sidePart<undefined>("worktrees");
const title = messages.message("title");
const info = ["info"] as const;
const none = [] as const;

type Start = { project: WorkspaceId; open: (id: WorkspaceId) => void };
type Pick = (location: Location, context: Context) => Promise<void>;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	// A rail menu is unmounted after its action. Keep the sheet in the page.
	let show: ((start: Start) => void) | undefined;
	pageHold(self, function Sheets() {
		const [start, set] = useState<Start>();
		useEffect(() => {
			show = set;
			return () => {
				show = undefined;
			};
		}, []);
		if (!start) return null;
		return (
			<RowSheet Icon={CallSplitIcon} title="Worktrees" line={null} onClose={() => set(undefined)}>
				{() => <StartSession {...start} />}
			</RowSheet>
		);
	});
	self.contribute(CodingRailActions, [
		{
			id: "local.worktrees.open",
			order: 21,
			title,
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
			async run(row, _ctx, links) {
				// On phones the rail action closes its own sheet (and any sheets above it)
				// when run resolves. Open ours after that close, not on top of it.
				requestAnimationFrame(() =>
					show?.({ project: row.workspace, open: (workspace) => links.open({ kind: "workspace", workspace }) }),
				);
			},
		},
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
		<div className={styles.panel} data-worktrees="">
			<LocationPicker workspace={project} value={location} look="pill" onChange={choose} />
			{available && location ? (
				<List key={`${location.machine}:${location.folder}`} {...props} location={location} />
			) : (
				<p>Choose a Git folder on an available machine with Use access.</p>
			)}
		</div>
	);
}

type Row = Repository["rows"][number];
type Screen = { kind: "list" | "new" | "existing" } | { kind: "select" | "remove"; row: Row };
function List({ project, location, session, current, pick }: Props & { location: Location }) {
	const { machine, folder } = location;
	const hold = useHeld(Worktrees, { workspace: project, machine }, none);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const { run, pending, error, overlap } = useAction(held);
	const [repo, setRepo] = useState<Repository>();
	const [revision, refresh] = useState(0);
	const [screen, set] = useState<Screen>({ kind: "list" });
	const [branch, name] = useState("");
	const [base, from] = useState("");
	const [confirmed, confirm] = useState(false);
	const [notice, tell] = useState("");
	useEffect(() => {
		if (!api) return;
		let live = true;
		setRepo(undefined);
		void overlap((ctx) => api.inspect({ folder }, ctx)).then((answer) => {
			if (live && answer.kind === "done") setRepo(answer.value);
		});
		return () => {
			live = false;
		};
	}, [api, folder, revision, overlap]);
	if (!api) return <p>{hold.kind === "loading" ? "Loading…" : "Worktrees unavailable"}</p>;
	const reset = () => {
		set({ kind: "list" });
		confirm(false);
		tell("");
	};
	const reload = () => {
		reset();
		refresh((n) => n + 1);
	};
	const existing = screen.kind === "existing";
	const submit = () =>
		void run(async (ctx) => {
			if (!repo || screen.kind === "list") return;
			let destination;
			if ("row" in screen) {
				const { root, branch, head } = screen.row;
				const target: Target = { root, branch, head };
				if (screen.kind === "remove") {
					if (confirmed) await api.remove({ folder, target }, ctx);
					reload();
					return;
				}
				destination = await api.select({ folder, target }, ctx);
			} else {
				const ref = existing ? branch : base;
				const commit = ref ? repo.branches.find((b) => b.name === ref)?.commit : repo.head;
				if (!commit) return;
				destination = await api.create(
					{ folder, plan: { mode: existing ? "existing" : "new", branch, base, root: repo.root, commit } },
					ctx,
				);
				tell(`Created ${destination}. If opening fails, refresh and select this checkout.`);
			}
			await pick({ machine, folder: destination }, ctx);
			reload();
		});
	const action = session ? "Move conversation" : "Start session";
	return (
		<fieldset disabled={pending}>
			<div className={styles.bar}>
				{screen.kind !== "list" ? (
					<button onClick={reset}>‹ Back</button>
				) : (
					<button
						disabled={!repo}
						onClick={() => {
							name(`pi/${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(16).padStart(8, "0")}`);
							from("");
							set({ kind: "new" });
						}}
					>
						＋ New worktree
					</button>
				)}
				<button onClick={reload}>Refresh</button>
			</div>
			{pending && <p role="status">Working…</p>}
			{notice && <p>{notice}</p>}
			{error && <p role="alert">{error}</p>}
			{repo &&
				(screen.kind === "list" ? (
					repo.rows.map((row) => {
						const here =
							current?.machine === machine && current.folder === `${row.root}/${repo.prefix}`.replace(/\/$/, "");
						return (
							<div className={styles.row} key={row.root}>
								<button className={styles.pick} disabled={here} onClick={() => set({ kind: "select", row })}>
									<strong>{row.branch || `Detached · ${row.head.slice(0, 8)}`}</strong>
									{row.inUse && <span>● In use</span>}
									<small>{row.root}</small>
									{row.locked && <small>Locked</small>}
									{row.dirty && <small>Changes or status unavailable</small>}
								</button>
								{!here &&
									!row.main &&
									!row.inUse &&
									!row.locked &&
									!row.dirty &&
									row.branch &&
									row.root !== repo.root && <button onClick={() => set({ kind: "remove", row })}>Remove</button>}
							</div>
						);
					})
				) : "row" in screen ? (
					<>
						<strong>{screen.row.branch || screen.row.head}</strong>
						<small>{screen.row.root}</small>
						{screen.kind === "select" ? (
							<>
								<p>This folder is shared. Other conversations using it see your changes.</p>
								<button onClick={submit}>{action}</button>
							</>
						) : (
							<>
								<p>
									Remove this folder, keeping the branch? Only this project’s live sessions and visible session archives
									are checked.
								</p>
								<label>
									<input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} /> Nothing else
									uses this folder.
								</label>
								<button disabled={!confirmed} onClick={submit}>
									Remove worktree
								</button>
							</>
						)}
					</>
				) : (
					<>
						<div className={styles.bar}>
							<button
								aria-pressed={!existing}
								onClick={() => {
									set({ kind: "new" });
									name("");
								}}
							>
								New branch
							</button>
							<button
								aria-pressed={existing}
								onClick={() => {
									set({ kind: "existing" });
									name("");
								}}
							>
								Existing branch
							</button>
						</div>
						<label>
							{existing ? "Local branch" : "Start from"}
							<select value={existing ? branch : base} onChange={(e) => (existing ? name : from)(e.target.value)}>
								<option value="">{existing ? "Choose a branch" : `HEAD · ${repo.current}`}</option>
								{repo.branches.map((b) => (
									<option key={b.name} value={b.name} disabled={existing && b.taken}>
										{b.name}
										{existing && b.taken ? " (checked out)" : ""}
									</option>
								))}
							</select>
						</label>
						{!existing && (
							<label>
								Branch name
								<input data-worktree-name="" value={branch} onChange={(e) => name(e.target.value)} />
							</label>
						)}
						<p>Uncommitted changes stay in the original folder.</p>
						<button disabled={!branch || !!notice} onClick={submit}>
							{session ? "Create and move" : "Create and start session"}
						</button>
					</>
				))}
		</fieldset>
	);
}
