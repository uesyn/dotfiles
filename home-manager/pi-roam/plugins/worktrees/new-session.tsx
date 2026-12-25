import { Button, Heading, IconButton, SegmentedControl } from "@earendil-works/elanor-react";
import { mayMake, PI_WORKSPACE, Pi, sessionOf, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace, type LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RefreshIcon,
	RowList,
	RowNote,
	ValueRow,
	useAction,
	useCommand,
	useHeld,
	useLinks,
	useRolePlaces,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { StartComposerProps } from "@earendil-works/pi-roam/v1/web/coding";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { FirstLogin, LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import { messages, Worktrees, type Source, type Target } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";
import styles from "./worktrees.module.css";

export const startCommand = { id: worktreesPlugin.id("start"), title: messages.message("start"), keys: ["mod+enter"] };
const makes = { makes: SessionWorkspace } as const;
const read = ["info", "makes"] as const;
const none = [] as const;
function randomBranch() {
	return `pi/${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(16).padStart(8, "0")}`;
}

export function NewSession(props: StartComposerProps) {
	return <Start key={props.place} {...props} />;
}

function Start({ place, onStarted }: StartComposerProps) {
	const [project, choose] = useState(place);
	const [name, rename] = useState("");
	const places = useRolePlaces(PI_WORKSPACE, makes);
	const rows = places.kind === "ready" ? places.rows : [];
	const action = useAction();
	return (
		<div className={`${styles.panel} ${styles.start}`} data-worktrees-start="">
			<Heading level={2}>New session</Heading>
			<fieldset disabled={action.pending} aria-busy={action.pending}>
				<RowList>
					<InputRow label="Name" placeholder="Optional" value={name} onChange={rename} />
					<PickRow
						label="Project"
						data={{ "data-start-project": "" }}
						value={project}
						placeholder="Choose a project"
						options={rows.map((row) => ({
							value: row.workspace,
							label:
								row.kind === Pi.name
									? "Global"
									: row.path
											.slice(1)
											.map((step) => step.name)
											.join(" › ") || row.name,
						}))}
						onPick={(id) => {
							const row = rows.find((r) => r.workspace === id);
							if (row) choose(row.workspace);
						}}
					/>
				</RowList>
				<Settings key={project} place={project} name={name.trim()} onStarted={onStarted} action={action} />
			</fieldset>
		</div>
	);
}

type SettingsProps = StartComposerProps & { name: string; action: ReturnType<typeof useAction> };
function Settings({ place, name, onStarted, action }: SettingsProps) {
	const workspace = useWorkspace(place, read);
	const nearest = useNearestDefaults(place);
	const machines = useMachines(place);
	const offered = useSessionModels(place, "new");
	const links = useLinks();
	const [picked, pick] = useState<LocationChoice>();
	const [override, changeModel] = useState<ModelChoice>();
	const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
	const preset = defaults?.location;
	const [created, remember] = useState<{ location: Location; target: Target }>();
	const devices = useThings(place, { kind: ThisDevice });
	const device = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;
	const choice = picked ?? preset ?? null;
	const machine =
		created?.location.machine ?? (choice?.kind === "folder" ? choice.location.machine : (choice?.machine ?? device));
	const selected = machines.kind === "ready" ? machines.rows.find((m) => m.machine === machine) : undefined;
	const available =
		machines.kind === "ready"
			? machines.rows.filter((row) => row.agentsWork && row.access === "use" && row.status === "ready")
			: [];
	const ready = available.some((m) => m.machine === machine);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const model = override ?? defaults?.model ?? firstOffered(models);
	const valid =
		model && models?.some((p) => p.provider === model.provider && p.models.some((m) => m.model === model.model));
	const here = workspace.kind === "ready" ? workspace.held : undefined;
	const make = here?.can.make;
	const allowed = make && here && mayMake(here.data.makes, SessionWorkspace);
	const project = here?.data.info.kind === Project.name;
	const folder = created?.location.folder ?? (choice?.kind === "folder" ? choice.location.folder : undefined);
	const git = project && allowed && ready && folder && machine ? { workspace: place, machine } : undefined;
	const hold = useHeld(Worktrees, git, none);
	const api = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction();
	const [revision, refresh] = useState(0);
	const [scan, scanned] = useState<{ key: string; source?: Source | null; error?: string }>();
	const pathKey = JSON.stringify([machine, folder]);
	const [lastRepo, setLastRepo] = useState<string>();
	const key = JSON.stringify([pathKey, revision]);
	useEffect(() => {
		if (created || !api || !folder) return;
		let live = true;
		void overlap((ctx) => api.source({ folder }, ctx)).then((result) => {
			if (!live) return;
			if (result.kind === "done" && result.value) setLastRepo(pathKey);
			scanned(result.kind === "done" ? { key, source: result.value } : { key, error: result.error });
		});
		return () => {
			live = false;
		};
	}, [api, created, folder, key, overlap, pathKey]);
	const result = api && scan?.key === key ? scan : undefined;
	const repo = result?.source;
	const [local, setLocal] = useState(false);
	const [branch, setBranch] = useState(randomBranch);
	const [base, setBase] = useState("");

	const [stage, setStage] = useState("");
	const life = useRef<AbortController | null>(null);
	useEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		return () => controller.abort();
	}, []);
	// A repository disappearing during refresh must not change the user's choice to Local.
	const confirmLocal = result?.source === null && lastRepo === pathKey && !local;
	const newTree = !!repo && !local;
	const commit = base ? repo?.branches.find((b) => b.name === base)?.commit : repo?.head;
	const duplicate = repo?.branches.some((b) => b.name === branch);
	const scanError =
		hold.kind === "failed"
			? hold.error
			: hold.kind === "unavailable"
				? (hold.why ?? "Worktrees unavailable.")
				: result?.error;
	const waiting = git && !created && !result && !scanError;
	const canStart =
		allowed &&
		ready &&
		valid &&
		nearest.kind === "ready" &&
		(created ? !!api : !git || (result?.source !== undefined && !confirmLocal)) &&
		!action.pending &&
		(created || !newTree || (commit && branch.trim() && !duplicate));
	function move(to: LocationChoice) {
		pick(
			project && preset?.kind === "folder" && to.kind === "folder" && to.location.machine === preset.location.machine
				? preset
				: to,
		);
		setLocal(false);
		setBase("");
	}
	function start() {
		if (!canStart || !make || !model) return;
		const signal = life.current?.signal;
		if (!signal || signal.aborted) return;
		void action.run(async (context) => {
			const ctx = withAbortSignal(signal, context);
			// Omit untouched defaults: null explicitly asks for a scratch folder on This device.
			let location = picked;
			let title = name || created?.target.branch;
			if (created) {
				if (!api) return;
				setStage("Checking worktree…");
				const checked = await api.select({ folder: created.location.folder, target: created.target }, ctx);
				if (checked !== created.location.folder) throw Error("Worktree folder changed.");
				location = { kind: "folder", location: created.location };
			} else if (newTree) {
				if (!repo || !api || !machine || !folder || !commit) return;
				setStage("Creating worktree…");
				const checkout = await api.create(
					{ folder, plan: { mode: "new", branch, base, root: repo.root, commit } },
					ctx,
				);
				location = { kind: "folder", location: { machine, folder: checkout.folder } };
				// Retry only the session write if checkout succeeded but Make failed.
				remember({ location: location.location, target: checkout.target });
				title ||= branch;
			}
			if (ctx.abortSignal?.aborted) return;
			setStage("Creating session…");
			const { workspace } = await make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title || "New session",
					input: {
						...(location === undefined ? {} : { location }),
						model,
						nameFromFirstMessage: !title,
						...(defaults?.shared === false ? { shared: false } : {}),
					},
				},
				ctx,
			);
			if (ctx.abortSignal?.aborted) return;
			if (onStarted) onStarted(sessionOf(workspace));
			else links.open({ kind: "workspace", workspace });
		});
	}
	useCommand(startCommand, canStart ? start : undefined);
	if (workspace.kind === "loading" || nearest.kind === "loading") return <RowNote>Loading…</RowNote>;
	if (!allowed) return <RowNote>Choose a project where you can create sessions.</RowNote>;
	if (nearest.kind === "failed") return <ErrorLine text={nearest.error} />;
	return (
		<>
			{created ? (
				<RowNote>
					Worktree created: {created.location.folder}. {action.error && "Retry to start a session there."}
				</RowNote>
			) : (
				<>
					<RowList>
						<PickRow
							label="Machine"
							value={machine ?? ""}
							placeholder={
								selected ? `${selected.name} (unavailable)` : machine ? "Unavailable machine" : "This device"
							}
							options={available.map((m) => ({ value: m.machine, label: m.name }))}
							onPick={(id) => {
								const row = available.find((m) => m.machine === id);
								if (row && row.machine !== machine)
									move(
										preset?.kind === "folder"
											? {
													kind: "folder",
													location: { machine: row.machine, folder: preset.location.folder },
												}
											: { kind: "scratch", machine: row.machine },
									);
							}}
						/>
						{project && choice?.kind === "folder" ? (
							<ValueRow
								label="Folder"
								control={
									<>
										<span>{choice.location.folder}</span>
										{machine !== (preset?.kind === "folder" ? preset.location.machine : undefined) ? (
											<LocationPicker
												workspace={place}
												takes="folder"
												look="icon"
												value={choice.location}
												onChange={(location) => move({ kind: "folder", location })}
											/>
										) : null}
									</>
								}
							/>
						) : (
							<ValueRow
								label="Folder"
								control={
									<LocationPicker workspace={place} takes="choice" look="row" value={choice} onChange={move} />
								}
							/>
						)}
					</RowList>

					{git && (
						<div className={styles.bar}>
							<Heading level={3}>Worktree</Heading>
							<IconButton
								aria-label="Refresh branches"
								hierarchy="tertiary"
								density="compact"
								onClick={() => refresh((n) => n + 1)}
							>
								<RefreshIcon />
							</IconButton>
						</div>
					)}
					{waiting && <RowNote>Checking folder…</RowNote>}
					{result?.source === null && <RowNote>Not a Git repository. Local only.</RowNote>}
					{confirmLocal && (
						<Button hierarchy="secondary" onClick={() => setLocal(true)}>
							Use Local
						</Button>
					)}
					{repo && (
						<>
							<SegmentedControl.Root
								aria-label="Working folder"
								density="compact"
								value={[local ? "local" : "new"]}
								onValueChange={([mode]) => {
									if (mode) setLocal(mode === "local");
								}}
							>
								<SegmentedControl.Item value="new">New worktree</SegmentedControl.Item>
								<SegmentedControl.Item value="local">Local</SegmentedControl.Item>
							</SegmentedControl.Root>
							{newTree && (
								<>
									<RowList>
										<PickRow
											label="Base branch"
											value={base || "HEAD"}
											onPick={(v) => setBase(v === "HEAD" ? "" : v)}
											options={[
												{ value: "HEAD", label: `HEAD · ${repo.current}` },
												...repo.branches.map((b) => ({ value: b.name, label: b.name })),
											]}
										/>
										<InputRow
											label="Branch name"
											end={
												<IconButton
													aria-label="Generate branch name"
													density="compact"
													hierarchy="tertiary"
													onClick={() => setBranch(randomBranch())}
												>
													<RefreshIcon />
												</IconButton>
											}
											value={branch}
											onChange={setBranch}
											data={{ "data-start-branch": "" }}
										/>
									</RowList>
									{duplicate && <RowNote>Branch already exists. Choose a new name.</RowNote>}
								</>
							)}
						</>
					)}
				</>
			)}
			{git && scanError && <ErrorLine text={scanError} />}
			{machines.kind === "failed" && <ErrorLine text={machines.error} />}
			{!ready && machines.kind !== "loading" && (
				<RowNote>Choose an available machine with Use and agent Work access.</RowNote>
			)}
			{created && !action.pending && (
				<Button
					hierarchy="tertiary"
					onClick={() => {
						remember(undefined);
						refresh((n) => n + 1);
					}}
				>
					Back to settings (keep worktree)
				</Button>
			)}
			<div className={styles.bar}>
				<Heading level={3}>Agent</Heading>
				{override ? (
					<Button hierarchy="tertiary" density="compact" onClick={() => changeModel(undefined)}>
						Reset to defaults
					</Button>
				) : (
					<RowNote>Session defaults</RowNote>
				)}
			</div>
			<RowList>
				<ModelPicker variant="rows" models={models} value={model} onChange={changeModel} addProvidersAt={place} />
			</RowList>
			{offered.kind === "failed" && <ErrorLine text={offered.error} />}
			{offered.kind === "unavailable" && <RowNote>{offered.why}</RowNote>}
			{models && !firstOffered(models) ? (
				<FirstLogin workspace={place} />
			) : (
				models && !valid && <RowNote>Choose an available model.</RowNote>
			)}
			<ErrorLine text={action.error} />
			<Button hierarchy="primary" disabled={!canStart} onClick={start}>
				{action.pending ? stage : "Start session"}
			</Button>
		</>
	);
}
