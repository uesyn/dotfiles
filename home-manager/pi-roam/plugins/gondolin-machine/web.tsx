import { Button, Field, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ComputerIcon,
	ConfirmSheet,
	PickRow,
	RowList,
	ErrorLine,
	type MakeProps,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMe,
	useMessages,
	useWatch,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULT_CONFIG, GondolinMachine, type LocalConfig } from "./contract.ts";
import { messages, pluginTexts } from "./messages.ts";
import { compilePolicy, evaluatePolicy, PolicyError, validatePolicy } from "./network/policy.js";
import styles from "./web.module.css";

export default defineFacet((_host, self) => {
	thingPage(self, GondolinMachine, {
		title: messages.message("kindTitle"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: LocalMake },
		settings: { component: LocalSettings },
	});
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
});

type Mount = { id: number; host: string; guest: string; readOnly: boolean };
type Env = { id: number; name: string; value: string };
type Condition = { type: "condition"; field: "host" | "method" | "path" | "protocol" | "port"; operator: "exact" | "domain" | "subdomain" | "wildcard" | "directory" | "prefix"; value: string | number };
type Group = { type: "group"; operator: "and" | "or"; children: (Group | Condition)[] };
type Policy = { defaultAction: "allow" | "deny"; rules: { name?: string; action: "allow" | "deny"; condition: Group }[] };
const newCondition = (field: Condition["field"] = "host"): Condition => ({ type: "condition", field, operator: "exact", value: field === "port" ? 443 : field === "protocol" ? "https" : field === "method" ? "GET" : "" });
const newGroup = (): Group => ({ type: "group", operator: "and", children: [newCondition()] });

type Translate = ReturnType<typeof messages.in>;

function policyError(policy: Policy, t: Translate): string | undefined {
	try { validatePolicy(policy); return undefined; }
	catch (error) { return error instanceof PolicyError ? t("policyDetail", t(error.code)) : t("invalidPolicy"); }
}

type Draft = {
	memory: string;
	cpus: string;
	networkPolicy: Policy;
	image: string;
	vmm: string;
	mounts: Mount[];
	env: Env[];
	rootfsMode: string;
	rootfsSize: string;
	startTimeoutMs: string;
};
export function draftOf(c: LocalConfig): Draft {
	return {
		memory: c.memory,
		cpus: String(c.cpus),
		networkPolicy: structuredClone(c.networkPolicy) as Policy,
		image: c.image ?? "",
		vmm: c.vmm ?? "",
		mounts: (c.mounts ?? []).map((m, id) => ({ ...m, readOnly: m.readOnly ?? false, id })),
		env: Object.entries(c.env ?? {}).map(([name, value], id) => ({ id, name, value })),
		rootfsMode: c.rootfs?.mode ?? "",
		rootfsSize: c.rootfs?.size === undefined ? "" : String(c.rootfs.size),
		startTimeoutMs: c.startTimeoutMs === undefined ? "" : String(c.startTimeoutMs),
	};
}
const normalGuest = (path: string) =>
	path.startsWith("/") &&
	path !== "/" &&
	path.length <= 4096 &&
	!path.endsWith("/") &&
	path
		.split("/")
		.slice(1)
		.every((part) => !!part && part !== "." && part !== "..");
export function errorOf(d: Draft, t: Translate = messages): string | undefined {
	const cpus = Number(d.cpus);
	if (!/^[1-9][0-9]*[MG]$/.test(d.memory) || d.memory.length > 16)
		return t("badMemory");
	if (!Number.isInteger(cpus) || cpus < 1 || cpus > 128) return t("badCpus");
	const networkError = policyError(d.networkPolicy, t);
	if (networkError) return networkError;
	if (d.mounts.length > 128) return t("tooManyMounts");
	const guests = new Set<string>();
	for (const mount of d.mounts) {
		if (!mount.host.startsWith("/") || mount.host.length > 4096) return t("badHostFolder");
		if (!normalGuest(mount.guest)) return t("badVmFolder");
		if (guests.has(mount.guest)) return t("duplicateMount");
		guests.add(mount.guest);
	}
	const names = new Set<string>();
	for (const variable of d.env) {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable.name))
			return t("badName");
		if (names.has(variable.name)) return t("duplicateName");
		if (variable.value.length > 32768) return t("longValue");
		names.add(variable.name);
	}
	if (d.image.length > 4096) return t("longImage");
	if (d.vmm && !["qemu", "krun", "firecracker"].includes(d.vmm)) return t("badBackend");
	if (d.rootfsMode && !["memory", "cow", "readonly"].includes(d.rootfsMode))
		return t("badMode");
	if (d.rootfsSize && (d.rootfsSize.length > 24 || !/^[1-9][0-9]*[KMGTP]?$/i.test(d.rootfsSize)))
		return t("badSize");
	if (d.startTimeoutMs && (!/^[1-9][0-9]*$/.test(d.startTimeoutMs) || !Number.isSafeInteger(Number(d.startTimeoutMs))))
		return t("badTimeout");
	return undefined;
}
export function configOf(d: Draft): LocalConfig | undefined {
	if (errorOf(d)) return undefined;
	const config: LocalConfig = {
		memory: d.memory,
		cpus: Number(d.cpus),
		networkPolicy: structuredClone(d.networkPolicy) as LocalConfig["networkPolicy"],
	};
	if (d.image) config.image = d.image;
	if (d.vmm) config.vmm = d.vmm as NonNullable<LocalConfig["vmm"]>;
	if (d.mounts.length) config.mounts = d.mounts.map(({ host, guest, readOnly }) => ({ host, guest, readOnly }));
	if (d.env.length) config.env = Object.fromEntries(d.env.map(({ name, value }) => [name, value]));
	if (d.rootfsMode || d.rootfsSize)
		config.rootfs = {
			...(d.rootfsMode ? { mode: d.rootfsMode as NonNullable<NonNullable<LocalConfig["rootfs"]>["mode"]> } : {}),
			...(d.rootfsSize ? { size: d.rootfsSize } : {}),
		};
	if (d.startTimeoutMs) config.startTimeoutMs = Number(d.startTimeoutMs);
	return config;
}

const actionOptions = (t: Translate) => (["allow", "deny"] as const).map(value => ({ value, label: t(value) }));
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"];
const methodChoice = (value: Condition["value"]) => METHODS.includes(String(value)) ? String(value) : "custom";
function GroupEditor({ t = messages, group, disabled, onChange, label, depth = 1 }: { t?: Translate; group: Group; disabled: boolean; onChange: (group: Group) => void; label: string; depth?: number }) {
	const replace = (index: number, node: Group | Condition) => onChange({ ...group, children: group.children.map((child, i) => i === index ? node : child) });
	return <fieldset className={styles.policyGroup} disabled={disabled}>
		<legend>{label}</legend>
		<RowList>
			<PickRow label={t("match")} value={group.operator}
				options={(["and", "or"] as const).map(value => ({ value, label: t(value) }))}
				onPick={disabled ? undefined : operator => onChange({ ...group, operator })} />
		</RowList>
		{group.children.length === 0 && <p className={styles.policyError} role="alert">{t("emptyGroup")}</p>}
		{group.children.map((child, index) => {
			const error = child.type === "condition" && policyError({ defaultAction: "deny", rules: [{ action: "allow", condition: { type: "group", operator: "and", children: [child] } }] }, t);
			return <div className={styles.policyChild} key={index}>
				{child.type === "group" ? <GroupEditor t={t} group={child} disabled={disabled} depth={depth + 1} label={t("group", index + 1)} onChange={(node) => replace(index, node)} /> :
					<Stack align="stretch" gap="small">
						<RowList>
							<PickRow<Condition["field"]> label={t("field")} value={child.field}
								options={(["host", "method", "path", "protocol", "port"] as const).map(value => ({ value, label: t(value) }))}
								onPick={disabled ? undefined : field => {
									if (field !== child.field) replace(index, newCondition(field));
								}} />
							{(child.field === "host" || child.field === "path") && (
								<PickRow<Condition["operator"]> label={t("matches")} value={child.operator}
									options={(child.field === "host" ? ["exact", "domain", "subdomain", "wildcard"] as const : ["exact", "directory", "prefix"] as const)
										.map(value => ({ value, label: t(value) }))}
									onPick={disabled ? undefined : operator => replace(index, { ...child, operator })} />
							)}
							{child.field === "protocol" && (
								<PickRow label={t("protocol")} value={String(child.value)}
									options={[{ value: "http", label: "HTTP" }, { value: "https", label: "HTTPS" }]}
									onPick={disabled ? undefined : value => replace(index, { ...child, value })} />
							)}
							{child.field === "method" && (
								<PickRow label={t("method")} value={methodChoice(child.value)}
									options={[...METHODS.map(value => ({ value, label: value })), { value: "custom", label: t("custom") }]}
									onPick={disabled ? undefined : value => {
										if (value !== methodChoice(child.value)) replace(index, { ...child, value: value === "custom" ? "" : value });
									}} />
							)}
						</RowList>
						{child.field !== "protocol" && (child.field !== "method" || methodChoice(child.value) === "custom") && (
							<Field.Root>
								<Field.Label>{child.field === "method" ? t("customMethod") : t("fieldValue", t(child.field))}</Field.Label>
								<Input disabled={disabled} value={String(child.value)} maxLength={4096}
									inputMode={child.field === "port" ? "numeric" : "text"}
									placeholder={child.field === "host" ? t("exampleHost") : child.field === "path" ? t("examplePath") : undefined}
									onValueChange={value => replace(index, { ...child, value: child.field === "port" && /^\d+$/.test(value) ? Number(value) : value })} />
							</Field.Root>
						)}
					</Stack>}
				{error && child.type === "condition" && <p className={styles.policyError}>{t("checkField", t(child.field), error)}</p>}
				<Button type="button" hierarchy="secondary" density="compact" onClick={() => onChange({ ...group, children: group.children.filter((_, i) => i !== index) })}>{child.type === "group" ? t("removeGroup", index + 1) : t("removeCondition", index + 1)}</Button>
			</div>;
		})}
		<div className={styles.policyActions}>
			<Button type="button" hierarchy="secondary" density="compact" disabled={group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, newCondition()] })}>{t("addCondition")}</Button>
			<Button type="button" hierarchy="secondary" density="compact" disabled={depth >= 4 || group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, newGroup()] })}>{t("addGroup")}</Button>
		</div>
	</fieldset>;
}

function GroupSummary({ t = messages, group }: { t?: Translate; group: Group }) {
	return <div className={styles.policyGroup}><strong>{group.operator === "and" ? t("and") : t("or")}</strong><ul className={styles.policyList}>
		{group.children.map((child, index) => <li key={index}>{child.type === "group" ? <GroupSummary t={t} group={child} /> : <>{t(child.field)} {t(child.operator)} <code className={styles.path}>{String(child.value)}</code></>}</li>)}
	</ul></div>;
}

/** The preview uses precisely the same evaluator as the VM's HTTP hook. */
export function previewDecision(policy: Policy, url: string, method: string) {
	const compiled = compilePolicy(policy);
	try {
		const request = new Request(url, { method });
		return evaluatePolicy(compiled, { url: request.url, method: request.method });
	} catch {
		return { action: "deny", reason: "invalid-request" } as const;
	}
}

export function NetworkPolicyPreview({ t = messages, policy, saved }: { t?: Translate; policy: Policy; saved: boolean }) {
	const [method, setMethod] = useState("GET");
	const [url, setUrl] = useState("");
	const [result, setResult] = useState<{ signature: string; decision?: ReturnType<typeof evaluatePolicy>; error?: boolean }>();
	const signature = JSON.stringify({ policy, method, url });
	const current = result?.signature === signature ? result : undefined;
	return <section className={styles.policyPreview} aria-label={t("testNetwork")}>
		<h4>{t("testPolicy")}</h4><p className={styles.description}>{saved ? t("testSaved") : t("testDraft")} {t("testLimits")}</p>
		<div className={styles.conditionRow}><label>{t("method")} <Input value={method} onValueChange={setMethod} placeholder={t("exampleMethod")} /></label><label>{t("url")} <Input type="url" value={url} onValueChange={setUrl} placeholder={t("exampleUrl")} /></label><Button type="button" hierarchy="secondary" density="compact" onClick={() => {
			try { setResult({ signature, decision: previewDecision(policy, url, method) }); }
			catch { setResult({ signature, error: true }); }
		}}>{t("evaluate")}</Button></div>
		{current?.error && <p className={styles.policyError} role="alert">{policyError(policy, t) ?? t("cannotEvaluate")}</p>}
		{current?.decision && <div role="status"><strong>{current.decision.action === "allow" ? t("allowResult") : t("denyResult")}</strong>{" — "}{current.decision.reason === "rule" && current.decision.ruleIndex !== undefined ? t("matched", current.decision.ruleIndex + 1) + (policy.rules[current.decision.ruleIndex]?.name ? ` — ${policy.rules[current.decision.ruleIndex].name}` : "") : current.decision.reason === "default" ? t("noMatch") : t("invalidRequest")}</div>}
	</section>;
}

export function NetworkPolicyEditor({ t = messages, policy, disabled, onChange }: { t?: Translate; policy: Policy; disabled: boolean; onChange: (policy: Policy) => void }) {
	const updateRule = (index: number, rule: Policy["rules"][number]) => onChange({ ...policy, rules: policy.rules.map((r, i) => i === index ? rule : r) });
	const move = (index: number, direction: number) => { const rules = [...policy.rules]; const target = index + direction; [rules[index], rules[target]] = [rules[target], rules[index]]; onChange({ ...policy, rules }); };
	const error = policyError(policy, t);
	return <section aria-label={t("networkPolicy")} className={`${styles.section} ${styles.networkPolicy}`}>
		<h3 className={styles.sectionTitle}>{t("networkPolicy")}</h3>
		<p className={styles.description}>{t("networkHelp")}</p>
		<p className={styles.description}>{t("networkHints")}</p>
		<RowList>
			<PickRow label={t("defaultAction")} value={policy.defaultAction} options={actionOptions(t)}
				onPick={disabled ? undefined : defaultAction => onChange({ ...policy, defaultAction })} />
		</RowList>
		<p className={styles.description}>{policy.defaultAction === "allow" ? t("otherwiseAllow") : t("otherwiseDeny")}</p>
		{policy.rules.length === 0 && <p className={styles.description}>{t("noRulesDefault")}</p>}
		{policy.rules.map((rule, index) => <fieldset className={styles.card} disabled={disabled} key={index}>
			<legend className={styles.cardTitle}>{t("rule", index + 1)} · {rule.action === "allow" ? t("allowResult") : t("denyResult")}{rule.name ? ` · ${rule.name}` : ""}</legend>
			<RowList>
				<PickRow label={t("action")} value={rule.action} options={actionOptions(t)}
					onPick={disabled ? undefined : action => updateRule(index, { ...rule, action })} />
			</RowList>
			<div className={styles.conditionRow}>
			<label>{t("ruleName")} <Input value={rule.name ?? ""} maxLength={100} onValueChange={name => { const {name: _, ...rest} = rule; updateRule(index, name ? { ...rest, name } : rest); }} /></label></div>
			<details open><summary>{t("editConditions")}</summary><GroupEditor t={t} group={rule.condition} label={t("when")} disabled={disabled} onChange={(condition) => updateRule(index, { ...rule, condition })} /></details>
			<div className={styles.policyActions}><Button type="button" hierarchy="secondary" density="compact" disabled={index === 0} onClick={() => move(index, -1)}>{t("moveUp", index + 1)}</Button><Button type="button" hierarchy="secondary" density="compact" disabled={index === policy.rules.length - 1} onClick={() => move(index, 1)}>{t("moveDown", index + 1)}</Button><Button type="button" hierarchy="secondary" density="compact" disabled={policy.rules.length >= 256} onClick={() => onChange({ ...policy, rules: [...policy.rules.slice(0, index + 1), structuredClone(rule), ...policy.rules.slice(index + 1)] })}>{t("duplicateRule", index + 1)}</Button><Button type="button" hierarchy="secondary" density="compact" onClick={() => onChange({ ...policy, rules: policy.rules.filter((_, i) => i !== index) })}>{t("removeRule", index + 1)}</Button></div>
		</fieldset>)}
		<Button type="button" hierarchy="secondary" density="compact" disabled={disabled || policy.rules.length >= 256} onClick={() => onChange({ ...policy, rules: [...policy.rules, { action: "allow", condition: newGroup() }] })}>{t("addRule")}</Button>
		{error && <p className={styles.policyError} role="alert">{error}</p>}
		<p><strong>{policy.defaultAction === "allow" ? t("allowOthers") : t("denyOthers")}</strong></p>
		<NetworkPolicyPreview t={t} policy={policy} saved={false} />
	</section>;
}

function SavedNetworkPolicy({ t = messages, policy }: { t?: Translate; policy: Policy }) {
	return <section className={`${styles.section} ${styles.networkPolicy}`} aria-label={t("savedPolicy")}>
		<h3 className={styles.sectionTitle}>{t("readonlyPolicy")}</h3><p className={styles.description}>{t("savedHelp")}</p>
		{policy.rules.length === 0 && <p>{t("noRules")}</p>}
		{policy.rules.map((rule, index) => <article className={styles.card} key={index}><h4>{t("rule", index + 1)} · {rule.action === "allow" ? t("allowResult") : t("denyResult")}{rule.name ? ` · ${rule.name}` : ""}</h4><GroupSummary t={t} group={rule.condition} /></article>)}
		<p><strong>{policy.defaultAction === "allow" ? t("allowOthers") : t("denyOthers")}</strong></p>
		<NetworkPolicyPreview t={t} policy={policy} saved />
	</section>;
}

type FieldsProps = { t?: Translate; draft: Draft; setDraft: (draft: Draft) => void; disabled: boolean };
export function Fields({ t = messages, draft, setDraft, disabled }: FieldsProps) {
	const changeMount = (id: number, patch: Partial<Mount>) =>
		setDraft({ ...draft, mounts: draft.mounts.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
	const changeEnv = (id: number, patch: Partial<Env>) =>
		setDraft({ ...draft, env: draft.env.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
	return (
		<Stack className={styles.page} align="stretch" gap="medium" data-gondolin-fields>
			<section className={styles.section} aria-label={t("resources")}>
				<Stack align="stretch" gap="medium">
					<div className={styles.sectionHeader}>
						<h3 className={styles.sectionTitle}>{t("resources")}</h3>
						<p className={styles.description}>{t("resourcesHelp")}</p>
					</div>
					<div className={styles.resourceGrid}>
						<Field.Root>
							<Field.Label>{t("memory")}</Field.Label>
							<Input
								value={draft.memory}
								disabled={disabled}
								placeholder={t("exampleMemory")}
								onValueChange={(memory: string) => setDraft({ ...draft, memory })}
							/>
							<Field.Description>{t("memoryExample")}</Field.Description>
						</Field.Root>
						<Field.Root>
							<Field.Label>{t("cpus")}</Field.Label>
							<Input
								value={draft.cpus}
								disabled={disabled}
								inputMode="numeric"
								onValueChange={(cpus: string) => setDraft({ ...draft, cpus })}
							/>
							<Field.Description>{t("cpuRange")}</Field.Description>
						</Field.Root>
					</div>
				</Stack>
			</section>
			<NetworkPolicyEditor t={t} policy={draft.networkPolicy} disabled={disabled} onChange={(networkPolicy) => setDraft({ ...draft, networkPolicy })} />
			<section className={styles.section} aria-label={t("folders")}>
				<Stack align="stretch" gap="small">
					<div className={styles.sectionHeader}>
						<h3 className={styles.sectionTitle}>{t("folders")}</h3>
						<p className={styles.description}>
							{t("foldersHelp")}
						</p>
					</div>
					{draft.mounts.length === 0 ? (
						<div className={styles.card}>
							<p className={styles.description}>
								{t("noFolders")}
							</p>
						</div>
					) : null}
					{draft.mounts.map((row, index) => (
						<fieldset className={styles.card} key={row.id} disabled={disabled}>
							<legend className={styles.cardTitle}>{t("folder", index + 1)}</legend>
							<p className={styles.description}>
								{t("host")} <code className={styles.path}>{row.host || t("notSet")}</code> → {t("vm")}{" "}
								<code className={styles.path}>{row.guest || t("notSet")}</code> ·{" "}
								{row.readOnly ? t("readOnly") : t("readWrite")}
							</p>
							<Stack align="stretch" gap="small">
								<div className={styles.mountGrid}>
									<Field.Root>
										<Field.Label>{t("hostFolder")}</Field.Label>
										<Input
											value={row.host}
											placeholder={t("exampleHostFolder")}
											disabled={disabled}
											onValueChange={(host: string) => changeMount(row.id, { host })}
										/>
										<Field.Description>{t("hostPath")}</Field.Description>
									</Field.Root>
									<Field.Root>
										<Field.Label>{t("vmFolder")}</Field.Label>
										<Input
											value={row.guest}
											placeholder={t("exampleVmFolder")}
											disabled={disabled}
											onValueChange={(guest: string) => changeMount(row.id, { guest })}
										/>
										<Field.Description>{t("vmPath")}</Field.Description>
									</Field.Root>
								</div>
								<RowList>
									<CheckRow label={t("readOnly")} checked={row.readOnly} disabled={disabled}
										onChange={readOnly => changeMount(row.id, { readOnly })} />
								</RowList>
								<Button
									type="button"
									hierarchy="tertiary"
									disabled={disabled}
									onClick={() => setDraft({ ...draft, mounts: draft.mounts.filter((m) => m.id !== row.id) })}
								>
									{t("removeFolder", index + 1)}
								</Button>
							</Stack>
						</fieldset>
					))}
					<Button
						type="button"
						hierarchy="secondary"
						disabled={disabled || draft.mounts.length >= 128}
						onClick={() =>
							setDraft({
								...draft,
								mounts: [
									...draft.mounts,
									{ id: Math.max(-1, ...draft.mounts.map(row => row.id)) + 1, host: "", guest: "/workspace", readOnly: true },
								],
							})
						}
					>
						{t("addFolder")}
					</Button>
					<p className={styles.description}>
						{t("locationHint")}
					</p>
				</Stack>
			</section>
			<details className={styles.advanced}>
				<summary>{t("advanced")}</summary>
				<Stack className={styles.advancedBody} align="stretch" gap="small">
					<Field.Root>
						<Field.Label>{t("image")}</Field.Label>
						<Input
							value={draft.image}
							disabled={disabled}
							placeholder={t("defaultImage")}
							onValueChange={(image: string) => setDraft({ ...draft, image })}
						/>
					</Field.Root>
					<RowList>
						<PickRow label={t("backend")} value={draft.vmm}
							options={[
								{ value: "", label: t("defaultValue") }, { value: "qemu", label: "QEMU" },
								{ value: "krun", label: "krun" }, { value: "firecracker", label: "Firecracker" },
							]}
							onPick={disabled ? undefined : vmm => setDraft({ ...draft, vmm })} />
						<PickRow label={t("rootMode")} value={draft.rootfsMode}
							options={[
								{ value: "", label: t("defaultValue") }, { value: "memory", label: t("memory") },
								{ value: "cow", label: t("cow") }, { value: "readonly", label: t("readonly") },
							]}
							onPick={disabled ? undefined : rootfsMode => setDraft({ ...draft, rootfsMode })} />
					</RowList>
					<Field.Root>
						<Field.Label>{t("rootSize")}</Field.Label>
						<Input
							value={draft.rootfsSize}
							placeholder={t("defaultValue")}
							disabled={disabled}
							onValueChange={(rootfsSize: string) => setDraft({ ...draft, rootfsSize })}
						/>
						<Field.Description>{t("sizeExample")}</Field.Description>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("timeout")}</Field.Label>
						<Input
							value={draft.startTimeoutMs}
							placeholder={t("defaultValue")}
							disabled={disabled}
							inputMode="numeric"
							onValueChange={(startTimeoutMs: string) => setDraft({ ...draft, startTimeoutMs })}
						/>
					</Field.Root>
					<h4>{t("environment")}</h4>
					<Text>{t("envWarning")}</Text>
					{draft.env.map((row, index) => (
						<fieldset className={styles.card} key={row.id} disabled={disabled}>
							<legend className={styles.cardTitle}>{t("variable", index + 1)}</legend>
							<Stack align="stretch" gap="small">
								<Field.Root>
									<Field.Label>{t("name")}</Field.Label>
									<Input
										value={row.name}
										disabled={disabled}
										placeholder={t("exampleName")}
										onValueChange={(name: string) => changeEnv(row.id, { name })}
									/>
								</Field.Root>
								<Field.Root>
									<Field.Label>{t("value")}</Field.Label>
									<Input
										value={row.value}
										disabled={disabled}
										onValueChange={(value: string) => changeEnv(row.id, { value })}
									/>
								</Field.Root>
								<Button
									type="button"
									hierarchy="tertiary"
									disabled={disabled}
									onClick={() => setDraft({ ...draft, env: draft.env.filter((e) => e.id !== row.id) })}
								>
									{t("removeVariable", index + 1)}
								</Button>
							</Stack>
						</fieldset>
					))}
					<Button
						type="button"
						hierarchy="secondary"
						disabled={disabled}
						onClick={() =>
							setDraft({ ...draft, env: [...draft.env, { id: draft.env.reduce((n, row) => Math.max(n, row.id + 1), 0), name: "", value: "" }] })
						}
					>
						{t("addVariable")}
					</Button>
				</Stack>
			</details>
			{errorOf(draft, t) ? <ErrorLine text={errorOf(draft, t)} /> : null}
		</Stack>
	);
}
function LocalMake(props: MakeProps<LocalConfig>) {
	const me = useMe();
	const { t } = useMessages(messages);
	return me?.kind === "person" && me.owner ? <OwnerMake {...props} /> : <Text>{t("ownerOnly")}</Text>;
}
function OwnerMake({ onState, blocked }: MakeProps<LocalConfig>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(() => draftOf(DEFAULT_CONFIG));
	useMakeState(onState, () => {
		const config = configOf(draft);
		return config === undefined
			? { kind: "missing", line: errorOf(draft, t) ?? t("badSettings") }
			: { kind: "ready", input: config };
	}, [draft, t]);
	return <Fields t={t} draft={draft} setDraft={setDraft} disabled={blocked} />;
}
type VmState = "stopped" | "starting" | "running" | "stopping" | "error" | "unknown" | "stop_failed";

/** Unknown or transitional state always fails closed. */
export function settingsEnabled(state: VmState | undefined, canEdit: boolean, pending: boolean): boolean {
	return state === "stopped" && canEdit && !pending;
}

/** Controls are separate from the form so a running VM can never be edited from this screen. */
export function LifecycleControls({
	t = messages,
	state,
	pending,
	canEdit,
	dirty,
	confirming,
	mounts,
	onStart,
	onAskStop,
	onCancelStop,
	onStop,
}: {
	t?: Translate;
	state: VmState | undefined;
	pending: boolean;
	canEdit: boolean;
	dirty: boolean;
	confirming: boolean;
	mounts: NonNullable<LocalConfig["mounts"]>;
	onStart: () => void;
	onAskStop: () => void;
	onCancelStop: () => void;
	onStop: () => Promise<void>;
}) {
	return (
		<section className={styles.card} aria-label={t("status")}>
			<h3 className={styles.statusTitle}>{t("status")}</h3>
			{state === undefined ? <Text>{t("loading")}</Text> : null}
			{state === "stopped" ? (
				<Stack align="start" gap="small">
					<Text>{t("stopped")}</Text>
					{canEdit && dirty ? <Text>{t("saveFirst")}</Text> : null}
					{canEdit ? (
						<Button type="button" disabled={pending || dirty} onClick={onStart}>
							{t("start")}
						</Button>
					) : null}
				</Stack>
			) : null}
			{state === "starting" ? <Text>{t("starting")}</Text> : null}
			{state === "stopping" ? <Text>{t("stopping")}</Text> : null}
			{state === "unknown" || state === "stop_failed" ? (
			<Stack align="start" gap="small">
				<Text>{state === "unknown" ? t("unknown") : t("stopFailed")} {t("locked")}</Text>
				{canEdit ? <Button type="button" disabled={pending} pending={pending} onClick={() => void onStop()}>{t("retry")}</Button> : null}
			</Stack>
			) : null}
			{state === "error" ? (
				<Text>
					{t("uncertain")}
				</Text>
			) : null}
			{state === "running" ? (
				<Stack align="start" gap="small">
					<Text>{t("running")}</Text>
					{canEdit && !confirming ? (
						<Button type="button" disabled={pending} onClick={onAskStop}>
							{t("stop")}
						</Button>
					) : null}
					{canEdit && confirming ? (
						<ConfirmSheet
							title={t("confirmStop")}
							act={t("stop")}
							text={<>{t("disconnect")}<br />{t("fileWarning")}</>}
							onClose={onCancelStop}
							onConfirm={onStop}
						>
							<h4>{t("configuredFolders")}</h4>
							<Text>{mounts.length ? t("mountWarning") : t("noMounts")}</Text>
							{mounts.length > 0 && (
								<ul className={styles.mountSummary}>
									{mounts.map((mount) => (
										<li className={styles.path} key={mount.guest}>
											{t("mountMapping", mount.guest, mount.host, mount.readOnly ? t("mountReadOnly") : t("mountWritable"))}
										</li>
									))}
								</ul>
							)}
						</ConfirmSheet>
					) : null}
				</Stack>
			) : null}
		</section>
	);
}

/** A concise view of the active settings while editing is locked. */
export function SavedSummary({ t = messages, config }: { t?: Translate; config: LocalConfig }) {
	const mounts = config.mounts ?? [];
	return (
		<Stack className={styles.page} align="stretch" gap="medium">
			<section className={styles.section} aria-label={t("current")}>
				<div className={styles.sectionHeader}>
					<h3 className={styles.sectionTitle}>{t("current")}</h3>
					<p className={styles.description}>{t("currentHelp")}</p>
				</div>
				<div className={styles.resourceGrid}>
					<div className={styles.card}>
						<p className={styles.description}>{t("memory")}</p>
						<p className={styles.cardTitle}>{config.memory}</p>
					</div>
					<div className={styles.card}>
						<p className={styles.description}>{t("cpus")}</p>
						<p className={styles.cardTitle}>{config.cpus}</p>
					</div>
					<div className={styles.card}>
						<p className={styles.description}>{t("network")}</p>
						<p className={styles.cardTitle}>{config.networkPolicy.defaultAction === "allow" ? t("enabledAllow") : t("enabledDeny")}</p>
					</div>
				</div>
			</section>
			<SavedNetworkPolicy t={t} policy={config.networkPolicy as Policy} />
			<section className={styles.section} aria-label={t("folders")}>
				<div className={styles.sectionHeader}>
					<h3 className={styles.sectionTitle}>{t("folders")}</h3>
					<p className={styles.description}>{t("availableFolders")}</p>
				</div>
				{mounts.length ? (
					mounts.map((mount) => (
						<div className={styles.card} key={mount.guest}>
							<div className={styles.cardHeader}>
								<p className={styles.cardTitle}>
									<code className={styles.path}>{mount.guest}</code>
								</p>
								<span className={styles.description}>{mount.readOnly ? t("readOnly") : t("readWrite")}</span>
							</div>
							<p className={styles.description}>
								{t("host")} <code className={styles.path}>{mount.host}</code>
							</p>
						</div>
					))
				) : (
					<div className={styles.card}>
						<p className={styles.description}>
							{t("noFolders")}
						</p>
					</div>
				)}
			</section>
			<details className={styles.advanced}>
				<summary>{t("advanced")}</summary>
				<div className={styles.advancedBody}>
					<p className={styles.description}>
						{t("imageSummary", config.image ?? t("defaultImage"), config.vmm ?? t("defaultValue"))}
					</p>
					<p className={styles.description}>
						{t("rootSummary", config.rootfs?.mode ? t(config.rootfs.mode) : t("defaultValue"))}
						{config.rootfs?.size !== undefined ? ` · ${config.rootfs.size}` : ""}
					</p>
					<p className={styles.description}>
						{t("counts", config.networkPolicy.rules.length, Object.keys(config.env ?? {}).length)}
					</p>
				</div>
			</details>
		</Stack>
	);
}

function LocalSettings({ held, readOnly }: ThingSettingsProps<typeof GondolinMachine>) {
	const current = useWatch(held.can.edit?.config);
	const state = useWatch(held.can.edit?.vmState);
	const { t } = useMessages(messages);
	if (current === null) return <Text>{t("ownerOnly")}</Text>;
	if (current === undefined) return null;
	return <SettingsForm held={held} current={current} state={state} readOnly={readOnly} />;
}
// A pristine form follows the live value. Only an actual edit pins the snapshot
// for the conditional write, including edits that are not valid configs yet.
type Changes = { expected: LocalConfig; draft: Draft };
export function draftChanges(expected: LocalConfig, draft: Draft): Changes | undefined {
	return JSON.stringify(draft) === JSON.stringify(draftOf(expected)) ? undefined : { expected, draft };
}

function SettingsForm({
	held,
	current,
	state,
	readOnly,
}: Pick<ThingSettingsProps<typeof GondolinMachine>, "held" | "readOnly"> & {
	current: LocalConfig;
	state: VmState | undefined;
}) {
	const { t } = useMessages(messages);
	const [changes, setChanges] = useState<Changes>();
	const draft = changes?.draft ?? draftOf(current);
	const conflict = !!changes && JSON.stringify(changes.expected) !== JSON.stringify(current);
	const setDraft = (value: Draft) => setChanges(draftChanges(changes?.expected ?? current, value));
	const [confirming, setConfirming] = useState(false);
	const action = useAction(held);
	const edit = readOnly ? undefined : held.can.edit;
	const config = configOf(draft);
	const unchanged = !changes;
	if (confirming && state !== "running") setConfirming(false);
	return (
		<Stack align="stretch" gap="small">
			<LifecycleControls
				t={t}
				state={state}
				pending={action.pending}
				canEdit={edit !== undefined}
				dirty={!unchanged}
				confirming={confirming && state === "running"}
				mounts={current.mounts ?? []}
				onAskStop={() => setConfirming(true)}
				onCancelStop={() => setConfirming(false)}
				onStart={() => {
					if (edit) void action.run((ctx) => edit.start(ctx));
				}}
				onStop={async () => {
					// The sheet unmounts at “stopping”; keep pending and any reconnect error on the form.
					if (edit) await action.run(ctx => edit.stop(ctx));
				}}
			/>
			{conflict && <ErrorLine text={t("settingsChanged")} />}
			{state === "stopped" && edit !== undefined ? (
				<Fields t={t} draft={draft} setDraft={setDraft} disabled={conflict || !settingsEnabled(state, true, action.pending)} />
			) : (
				<SavedSummary t={t} config={current} />
			)}
			{edit ? (
				<Stack direction="row" gap="small" wrap="wrap">
					<Button
						type="button"
						disabled={!settingsEnabled(state, true, action.pending) || conflict || config === undefined || unchanged}
						pending={action.pending}
						onClick={() => {
							if (!changes || !config || conflict) return;
							void action.run(ctx => edit.configureIfCurrent({ expected: changes.expected, config }, ctx))
								.then(result => {
									if (result.kind === "done") setChanges(undefined);
								});
						}}
					>
						{t("save")}
					</Button>
					<Button
						type="button"
						hierarchy="tertiary"
						disabled={!settingsEnabled(state, true, action.pending) || unchanged}
						onClick={() => setChanges(undefined)}
					>
						{t("discard")}
					</Button>
				</Stack>
			) : null}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
