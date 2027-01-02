import { Stack } from "@earendil-works/elanor-react";
import { checkValue, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ComputerIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	NotAvailable,
	PickRow,
	PluginTexts,
	RowList,
	RowNote,
	RowSheet,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMakeState,
	useMe,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { ContainerMachine, type Details, Discovery, LocalConfig, type Runtime } from "./contract.ts";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./web.module.css";

export default defineFacet((_host, self) => {
	thingPage(self, ContainerMachine, {
		title: messages.message("kindTitle"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: Make },
		settings: { component: Settings },
	});
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
});
const empty: LocalConfig = { runtime: "docker", id: "", created: "", user: "", cwd: "/" };
function Make({ onState, blocked }: MakeProps<LocalConfig>) {
	const { t } = useMessages(messages);
	const [result, setResult] = useState<{ config: LocalConfig; name: string }>();
	useMakeState(
		onState,
		() =>
			result
				? { kind: "ready", input: result.config, name: result.name }
				: { kind: "missing", line: t("selectAndTest") },
		[result, t],
	);
	return <Form initial={empty} blocked={blocked} tested={setResult} />;
}
function Settings({ held, readOnly }: ThingSettingsProps<typeof ContainerMachine>) {
	const { t } = useMessages(messages);
	const saved = useWatch(held.can.edit?.config);
	const action = useAction(held);
	const edit = held.can.edit;
	if (saved === null) return <RowNote>{t("ownerOnly")}</RowNote>;
	if (!saved || !edit) return null;
	return (
		<>
			<Form
				key={JSON.stringify(saved)}
				initial={saved}
				blocked={action.pending || readOnly}
				save={(config) => void action.run((ctx) => edit.configure(config, ctx))}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}
const noRead = [] as const;
function Form({
	initial,
	blocked,
	tested,
	save,
}: {
	initial: LocalConfig;
	blocked: boolean;
	tested?: (value?: { config: LocalConfig; name: string }) => void;
	save?: (config: LocalConfig) => void;
}) {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(Discovery, owner ? {} : undefined, noRead);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const { overlap, run, pending, error } = useAction(held);
	const [config, setConfig] = useState(initial);
	const [items, setItems] = useState<Details[]>();
	const [revision, refresh] = useState(0);
	const [showInfo, setShowInfo] = useState(false);
	const [passed, setPassed] = useState(false);
	const { runtime, id, created, user, cwd } = config;
	// biome-ignore lint/correctness/useExhaustiveDependencies: Refresh forces a new discovery request via revision.
	useEffect(() => {
		let current = true;
		setItems(undefined);
		setPassed(false);
		tested?.();
		if (api)
			void overlap((ctx) => api.list(runtime, ctx)).then((r) => {
				if (current && r.kind === "done") setItems(r.value);
			});
		return () => {
			current = false;
		};
	}, [api, runtime, revision, overlap, tested]);
	if (!owner) return <RowNote>{t("ownerOnly")}</RowNote>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return hold.why ? <RowNote>{hold.why}</RowNote> : <NotAvailable />;
	if (hold.kind === "loading") return <RowNote>{t("loading")}</RowNote>;
	const selected = items?.find((item) => item.id === id && item.created === created);
	const change = (next: LocalConfig) => {
		setConfig(next);
		setPassed(false);
		tested?.();
	};
	const busy = blocked || pending || !api;
	const valid = checkValue(LocalConfig, config) === undefined;
	const pick = (value: string) => {
		const row = items?.find((item) => item.id === value);
		if (row && row !== selected) change({ ...empty, runtime, id: row.id, created: row.created, cwd: row.cwd });
	};
	return (
		<Stack align="stretch" gap="small">
			<fieldset className={styles.fields} disabled={busy} aria-label={t("kindTitle")}>
				<RowList>
					<PickRow<Runtime>
						label={t("runtime")}
						value={runtime}
						options={[
							{ value: "docker", label: "Docker" },
							{ value: "podman", label: "Podman" },
							{ value: "container", label: "Apple container" },
						]}
						onPick={busy ? undefined : (value) => value !== runtime && change({ ...empty, runtime: value })}
					/>
					<PickRow
						label={t("runningContainer")}
						value={selected?.id ?? ""}
						placeholder={items?.length === 0 ? t("noContainers") : t("selectContainer")}
						options={(items ?? []).map((row) => ({
							value: row.id,
							label: `${row.name} · ${row.image} · ${row.id.slice(0, 12)}`,
						}))}
						onPick={busy || !items?.length ? undefined : pick}
					/>
					<ActionRow label={t("refresh")} disabled={busy} onChoose={() => refresh((n) => n + 1)} />
					{selected && (
						<>
							<InputRow
								label={t("user")}
								value={user}
								placeholder={selected.user || t("defaultUser")}
								onChange={(user) => change({ ...config, user })}
							/>
							<InputRow label={t("workingDirectory")} value={cwd} onChange={(cwd) => change({ ...config, cwd })} />
							<ValueRow label={t("information")} onChoose={() => setShowInfo(true)} />
						</>
					)}
				</RowList>
			</fieldset>
			{id && !selected && items && <ErrorLine text={t("unavailable", id.slice(0, 12))} />}
			{selected && !valid && <ErrorLine text={t("invalidConfig")} />}
			{selected && <RowNote>{t("accessHint")}</RowNote>}
			{selected && showInfo && (
				<RowSheet Icon={ComputerIcon} title={t("information")} line={selected.name} onClose={() => setShowInfo(false)}>
					{() => (
						<RowList>
							<ValueRow label={selected.image} description={<span className={styles.details}>{selected.id}</span>} />
							{(["mounts", "networks", "ports"] as const).map((key) => (
								<ValueRow
									key={key}
									label={t(key)}
									description={<span className={styles.details}>{[...new Set(selected[key])].join("\n") || "—"}</span>}
								/>
							))}
						</RowList>
					)}
				</RowSheet>
			)}
			{!items && pending && <RowNote>{t("loading")}</RowNote>}
			<ErrorLine text={error} />
			{selected && api && (
				<RowList>
					<ActionRow
						label={t("testConnection")}
						disabled={busy || !valid}
						onChoose={async () => {
							setPassed(false);
							tested?.();
							const r = await run((ctx) => api.test(config, ctx));
							if (r.kind === "done") {
								setPassed(true);
								tested?.({ config, name: selected.name });
							}
						}}
					/>
					{save && <ActionRow label={t("saveReconnect")} disabled={busy || !passed} onChoose={() => save(config)} />}
				</RowList>
			)}
			{passed && <RowNote><output>{t("connected", cwd)}</output></RowNote>}
		</Stack>
	);
}
