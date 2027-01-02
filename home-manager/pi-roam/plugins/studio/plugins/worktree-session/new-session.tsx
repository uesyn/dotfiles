import { Button, Heading, IconButton, SegmentedControl } from "@earendil-works/elanor-react";
import { mayMake, PI_WORKSPACE, Pi, type SessionId, sessionOf, withAbortSignal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace, type LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	InputRow,
	NotAvailable,
	PickRow,
	RefreshIcon,
	RowList,
	RowNote,
	ValueRow,
	useAction,
	useCommand,
	useHeld,
	useRolePlaces,
	useThings,
	useWorkspace,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { FirstLogin, LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Worktrees, type Source, type Target } from "./contract.ts";
import { worktreeSessionPlugin } from "./plugin.ts";
import { messages } from "./messages.ts";
import styles from "./worktrees.module.css";

export const startCommand = { id: worktreeSessionPlugin.id("start"), title: messages.message("start"), keys: ["mod+enter"] };
const makes = { makes: SessionWorkspace } as const;
const read = ["info", "makes"] as const;
const none = [] as const;
function randomBranch() {
	return `pi/${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(16).padStart(8, "0")}`;
}

type StartProps = { place: WorkspaceId; onStarted: (session: SessionId) => void };

export function NewSession(props: StartProps) {
	return <Start key={props.place} {...props} />;
}

function Start({ place, onStarted }: StartProps) {
	const { t } = useMessages(messages);
	const [project, choose] = useState(place);
	const [name, rename] = useState("");
	const places = useRolePlaces(PI_WORKSPACE, makes);
	const rows = places.kind === "ready" ? places.rows : [];
	const action = useAction();
	return (
		<div className={`${styles.panel} ${styles.start}`} data-worktrees-start="">
			<Heading level={2}>{t("sessionName")}</Heading>
			<fieldset disabled={action.pending} aria-busy={action.pending}>
				<RowList>
					<InputRow label={t("name")} placeholder={t("optional")} value={name} onChange={rename} />
					<PickRow
						label={t("project")}
						data={{ "data-start-project": "" }}
						value={project}
						placeholder={t("chooseProject")}
						options={rows.map((row) => ({
							value: row.workspace,
							label:
								row.kind === Pi.name
									? t("global")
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

type SettingsProps = StartProps & { name: string; action: ReturnType<typeof useAction> };
function Settings({ place, name, onStarted, action }: SettingsProps) {
	const { t } = useMessages(messages);
	const workspace = useWorkspace(place, read);
	const nearest = useNearestDefaults(place);
	const machines = useMachines(place);
	const offered = useSessionModels(place, "new");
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
	const [scan, scanned] = useState<{ key: string; revision: number; source?: Source | null; error?: string }>();
	const key = JSON.stringify([machine, folder]);
	// A Git probe is a point-in-time check, not a live branch list. Recheck on
	// return from another window, without disturbing a checkout or a retry.
	useEffect(() => {
		if (!api || created || action.pending) return;
		const recheck = () => refresh((n) => n + 1);
		window.addEventListener("focus", recheck);
		return () => window.removeEventListener("focus", recheck);
	}, [api, created, action.pending]);
	useEffect(() => {
		if (created || !api || !folder) return;
		const controller = new AbortController();
		void overlap((ctx) => api.source({ folder }, withAbortSignal(controller.signal, ctx))).then((result) => {
			if (controller.signal.aborted) return;
			scanned(result.kind === "done" ? { key, revision, source: result.value } : { key, revision, error: result.error });
		});
		return () => controller.abort();
	}, [api, created, folder, key, revision, overlap]);
	// Keep the same folder's inputs mounted during a refresh so focus and selection
	// survive. Only a result from the current revision may enable Start.
	const snapshot = api && scan?.key === key ? scan : undefined;
	const result = snapshot?.revision === revision ? snapshot : undefined;
	const repo = snapshot?.source;
	const [local, setLocal] = useState(false);
	const [branch, setBranch] = useState(randomBranch);
	const [base, setBase] = useState("");

	const [stage, setStage] = useState<"checking" | "creatingTree" | "creatingSession">("creatingSession");
	const life = useRef<AbortController | null>(null);
	useLayoutEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		return () => controller.abort();
	}, []);
	// An unavailable worktree must never silently switch the user to Local.
	const [confirmed, confirm] = useState<{ key: string; revision: number }>();
	const confirmLocal = (!git || result?.source === null) && (confirmed?.key !== key || confirmed.revision !== revision);
	const newTree = !!repo && !local;
	const commit = base ? repo?.branches.find((b) => b.name === base)?.commit : repo?.head;
	const duplicate = repo?.branches.some((b) => b.name === branch);
	const scanError =
		hold.kind === "failed"
			? hold.error
			: hold.kind === "unavailable"
				? (hold.why ?? t("unavailable"))
				: result?.error;
	const waiting = git && !created && !result && !scanError;
	const canStart =
		allowed &&
		ready &&
		valid &&
		nearest.kind === "ready" &&
		(created ? !!api : !confirmLocal && (!git || result?.source !== undefined)) &&
		!action.pending &&
		(created || !newTree || (commit && branch.trim() && !duplicate));
	function move(to: LocationChoice) {
		refresh((n) => n + 1);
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
				setStage("checking");
				const checked = await api.select({ folder: created.location.folder, target: created.target }, ctx);
				if (checked !== created.location.folder) throw Error(t("folderChanged"));
				location = { kind: "folder", location: created.location };
			} else if (newTree) {
				if (!repo || !api || !machine || !folder || !commit) return;
				setStage("creatingTree");
				const checkout = await api.create(
					{ folder, plan: { branch, base, root: repo.root, commit } },
					ctx,
				);
				location = { kind: "folder", location: { machine, folder: checkout.folder } };
				// Retry only the session write if checkout succeeded but Make failed.
				remember({ location: location.location, target: checkout.target });
				title ||= branch;
			}
			if (ctx.abortSignal?.aborted) return;
			setStage("creatingSession");
			const { workspace } = await make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: title || t("sessionName"),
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
			onStarted(sessionOf(workspace));
		});
	}
	useCommand(startCommand, canStart ? start : undefined);
	if (workspace.kind === "failed") return <ErrorLine text={workspace.error} />;
	if (workspace.kind === "unavailable") return workspace.why ? <RowNote>{workspace.why}</RowNote> : <NotAvailable />;
	if (nearest.kind === "failed") return <ErrorLine text={nearest.error} />;
	if (workspace.kind === "loading" || nearest.kind === "loading") return <RowNote>{t("loading")}</RowNote>;
	if (!allowed) return <RowNote>{t("chooseWritable")}</RowNote>;
	return (
		<>
			{created ? (
				<RowNote>
					{t("created", created.location.folder)} {action.error && t("retry")}
				</RowNote>
			) : (
				<>
					<RowList>
						<PickRow
							label={t("machine")}
							value={machine ?? ""}
							placeholder={
								selected ? t("offline", selected.name) : machine ? t("unavailableMachine") : t("thisDevice")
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
								label={t("folder")}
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
								label={t("folder")}
								control={
									<LocationPicker workspace={place} takes="choice" look="row" value={choice} onChange={move} />
								}
							/>
						)}
					</RowList>

					{git && (
						<div className={styles.bar}>
							<Heading level={3}>{t("worktree")}</Heading>
							<IconButton
								aria-label={t("refresh")}
								hierarchy="tertiary"
								density="compact"
								onClick={() => refresh((n) => n + 1)}
							>
								<RefreshIcon />
							</IconButton>
						</div>
					)}
					{waiting && <RowNote>{t("checkingFolder")}</RowNote>}
					{result?.source === null && <RowNote>{t("notRepo")}</RowNote>}
					{!git && <RowNote>{t("noRepo")}</RowNote>}
					{ready && confirmLocal && (
						<Button hierarchy="secondary" onClick={() => confirm({ key, revision })}>
							{t("useLocal")}
						</Button>
					)}
					{repo && (
						<>
							<SegmentedControl.Root
								aria-label={t("workingFolder")}
								density="compact"
								value={[local ? "local" : "new"]}
								onValueChange={([mode]) => {
									if (mode) setLocal(mode === "local");
								}}
							>
								<SegmentedControl.Item value="new">{t("newTree")}</SegmentedControl.Item>
								<SegmentedControl.Item value="local">{t("local")}</SegmentedControl.Item>
							</SegmentedControl.Root>
							{newTree && (
								<>
									<RowList>
										<PickRow
											label={t("base")}
											value={base || "HEAD"}
											onPick={(v) => setBase(v === "HEAD" ? "" : v)}
											options={[
												{ value: "HEAD", label: `HEAD · ${repo.current}` },
												...repo.branches.map((b) => ({ value: b.name, label: b.name })),
											]}
										/>
										<InputRow
											label={t("branch")}
											end={
												<IconButton
													aria-label={t("generate")}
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
									{base && !commit && <RowNote>{t("missingBase", base)}</RowNote>}
									{duplicate && <RowNote>{t("duplicate")}</RowNote>}
								</>
							)}
						</>
					)}
				</>
			)}
			{git && scanError && <ErrorLine text={scanError} />}
			{machines.kind === "failed" && <ErrorLine text={machines.error} />}
			{machines.kind === "unavailable" && (machines.why ? <RowNote>{machines.why}</RowNote> : <NotAvailable />)}
			{!ready && machines.kind === "ready" && <RowNote>{t("chooseMachine")}</RowNote>}
			{created && !action.pending && (
				<Button
					hierarchy="tertiary"
					onClick={() => {
						remember(undefined);
						refresh((n) => n + 1);
					}}
				>
					{t("back")}
				</Button>
			)}
			<div className={styles.bar}>
				<Heading level={3}>{t("agent")}</Heading>
				{override ? (
					<Button hierarchy="tertiary" density="compact" onClick={() => changeModel(undefined)}>
						{t("reset")}
					</Button>
				) : (
					<RowNote>{t("defaults")}</RowNote>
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
				models && !valid && <RowNote>{t("chooseModel")}</RowNote>
			)}
			<ErrorLine text={action.error} />
			<Button hierarchy="primary" disabled={!canStart} onClick={start}>
				{action.pending ? t(stage) : t("start")}
			</Button>
		</>
	);
}
