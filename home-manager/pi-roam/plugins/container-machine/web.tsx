import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	ErrorLine,
	type MakeProps,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMakeState,
	useMe,
	useMessages,
	useWatch,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { ContainerMachine, type Details, Discovery, type LocalConfig, type Runtime } from "./contract.ts";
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
	if (saved === null) return <p>{t("ownerOnly")}</p>;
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
	if (!owner) return <p>{t("ownerOnly")}</p>;
	const selected = items?.find((item) => item.id === id && item.created === created);
	const change = (next: LocalConfig) => {
		setConfig(next);
		setPassed(false);
		tested?.();
	};
	const busy = blocked || pending || !api;
	const valid =
		cwd.startsWith("/") && (!user || /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(:[a-zA-Z0-9_][a-zA-Z0-9_.-]*)?$/.test(user));
	return (
		<Stack align="stretch" gap="small">
			<fieldset className={styles.fields} disabled={busy}>
				<label>
					{t("runtime")}
					<select value={runtime} onChange={(e) => change({ ...empty, runtime: e.target.value as Runtime })}>
						<option value="docker">Docker</option>
						<option value="podman">Podman</option>
						<option value="container">Apple container</option>
					</select>
				</label>
				<label>
					{t("runningContainer")}
					<select
						value={selected?.id ?? ""}
						onChange={(e) => {
							const row = items?.find((item) => item.id === e.target.value);
							if (row) change({ ...empty, runtime, id: row.id, created: row.created, cwd: row.cwd });
						}}
					>
						<option value="" disabled>
							{items?.length === 0 ? t("noContainers") : t("selectContainer")}
						</option>
						{items?.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name} · {row.image} · {row.id.slice(0, 12)}
							</option>
						))}
					</select>
				</label>
				<Button disabled={busy} onClick={() => refresh((n) => n + 1)}>
					{t("refresh")}
				</Button>
				{id && !selected && items && (
					<p role="alert">{t("unavailable", id.slice(0, 12))}</p>
				)}
				{selected && (
					<>
						<label>
							{t("user")}
							<input
								value={user}
								maxLength={128}
								placeholder={selected.user || t("defaultUser")}
								onChange={(e) => change({ ...config, user: e.target.value })}
							/>
						</label>
						<label>
							{t("workingDirectory")}
							<input value={cwd} maxLength={4096} onChange={(e) => change({ ...config, cwd: e.target.value })} />
						</label>
						{!valid && <p>{t("invalidConfig")}</p>}
						<details>
							<summary>{t("information")}</summary>
							<p>
								{selected.image} · {selected.id}
							</p>
							{Object.entries({
								[t("mounts")]: selected.mounts,
								[t("networks")]: selected.networks,
								[t("ports")]: selected.ports,
							}).map(([title, rows]) => (
								<div key={title}>
									<strong>{title}</strong>
									{rows.length ? Array.from(new Set(rows)).map((row) => <div key={row}>{row}</div>) : " —"}
								</div>
							))}
						</details>
						<small>{t("accessHint")}</small>
					</>
				)}
			</fieldset>
			<ErrorLine text={error} />
			{selected && api && (
				<Button
					disabled={busy || !valid}
					onClick={async () => {
						setPassed(false);
						tested?.();
						const r = await run((ctx) => api.test(config, ctx));
						if (r.kind === "done") {
							setPassed(true);
							tested?.({ config, name: selected.name });
						}
					}}
				>
					{t("testConnection")}
				</Button>
			)}
			{passed && <output>{t("connected", cwd)}</output>}
			{save && (
				<Button disabled={busy || !passed} onClick={() => save(config)}>
					{t("saveReconnect")}
				</Button>
			)}
		</Stack>
	);
}
