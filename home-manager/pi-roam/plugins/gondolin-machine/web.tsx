import { Button, Field, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	ErrorLine,
	type MakeProps,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMe,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { DEFAULT_CONFIG, GondolinMachine, type LocalConfig } from "./contract.ts";
import { messages } from "./messages.ts";
import { compilePolicy, evaluatePolicy, validatePolicy } from "./network/policy.js";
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
	self.contribute(Translations, messages.translations);
});

type Mount = { id: number; host: string; guest: string; readOnly: boolean };
type Env = { id: number; name: string; value: string };
type Condition = { type: "condition"; field: "host" | "method" | "path" | "protocol" | "port"; operator: "exact" | "domain" | "subdomain" | "wildcard" | "directory" | "prefix"; value: string | number };
type Group = { type: "group"; operator: "and" | "or"; children: (Group | Condition)[] };
type Policy = { defaultAction: "allow" | "deny"; rules: { name?: string; action: "allow" | "deny"; condition: Group }[] };
const newCondition = (field: Condition["field"] = "host"): Condition => ({ type: "condition", field, operator: "exact", value: field === "port" ? 443 : field === "protocol" ? "https" : field === "method" ? "GET" : "" });
const newGroup = (): Group => ({ type: "group", operator: "and", children: [newCondition()] });

function policyError(policy: Policy): string | undefined {
	try { validatePolicy(policy); return undefined; }
	catch (error) { return error instanceof Error ? error.message : "Invalid network policy"; }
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
export function errorOf(d: Draft): string | undefined {
	const cpus = Number(d.cpus);
	if (!/^[1-9][0-9]*[MG]$/.test(d.memory) || d.memory.length > 16)
		return "Enter memory as a positive size, for example 1G or 512M.";
	if (!Number.isInteger(cpus) || cpus < 1 || cpus > 128) return "CPUs must be between 1 and 128.";
	const networkError = policyError(d.networkPolicy);
	if (networkError) return `Network policy: ${networkError}`;
	if (d.mounts.length > 128) return "At most 128 mounts are allowed.";
	const guests = new Set<string>();
	for (const mount of d.mounts) {
		if (!mount.host.startsWith("/") || mount.host.length > 4096) return "Each host folder must be an absolute path.";
		if (!normalGuest(mount.guest)) return "Each VM folder must be a normalized absolute path other than /.";
		if (guests.has(mount.guest)) return "Each VM folder can be mounted only once.";
		guests.add(mount.guest);
	}
	const names = new Set<string>();
	for (const variable of d.env) {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable.name))
			return "Environment variable names must start with a letter or underscore and contain only letters, numbers and underscores.";
		if (names.has(variable.name)) return "Each environment variable name must be unique.";
		if (variable.value.length > 32768) return "An environment variable value is too long.";
		names.add(variable.name);
	}
	if (d.image.length > 4096) return "Image is too long.";
	if (d.vmm && !["qemu", "krun", "firecracker"].includes(d.vmm)) return "Choose a valid VM backend.";
	if (d.rootfsMode && !["memory", "cow", "readonly"].includes(d.rootfsMode))
		return "Choose a valid root filesystem mode.";
	if (d.rootfsSize && (d.rootfsSize.length > 24 || !/^[1-9][0-9]*[KMGTP]?$/i.test(d.rootfsSize)))
		return "Enter a positive root filesystem size, for example 10G.";
	if (d.startTimeoutMs && (!/^[1-9][0-9]*$/.test(d.startTimeoutMs) || !Number.isSafeInteger(Number(d.startTimeoutMs))))
		return "Startup timeout must be a positive whole number of milliseconds.";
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

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"];
const fieldLabels: Record<Condition["field"], string> = { host: "Host", path: "Path", method: "Method", protocol: "Protocol", port: "Port" };
const operatorLabels: Record<Condition["operator"], string> = { exact: "is exactly", domain: "is domain or subdomain", subdomain: "is subdomain of", wildcard: "matches wildcard", directory: "is under directory", prefix: "starts with" };

function GroupEditor({ group, disabled, onChange, label, depth = 1 }: { group: Group; disabled: boolean; onChange: (group: Group) => void; label: string; depth?: number }) {
	const replace = (index: number, node: Group | Condition) => onChange({ ...group, children: group.children.map((child, i) => i === index ? node : child) });
	return <fieldset className={styles.policyGroup} disabled={disabled}>
		<legend>{label}</legend>
		<label>Match <select value={group.operator} onChange={(e) => onChange({ ...group, operator: e.target.value as Group["operator"] })}>
			<option value="and">All — AND</option><option value="or">Any — OR</option>
		</select> conditions in this group</label>
		{group.children.length === 0 && <p className={styles.policyError} role="alert">Add at least one condition or remove this group.</p>}
		{group.children.map((child, index) => <div className={styles.policyChild} key={index}>
			{child.type === "group" ? <GroupEditor group={child} disabled={disabled} depth={depth + 1} label={`Group ${index + 1}`} onChange={(node) => replace(index, node)} /> :
				<div className={styles.conditionRow}>
					<label>Field <select value={child.field} onChange={(e) => replace(index, newCondition(e.target.value as Condition["field"]))}>
						<option value="host">Host</option><option value="method">Method</option><option value="path">Path</option><option value="protocol">Protocol</option><option value="port">Port</option>
					</select></label>
					{(child.field === "host" || child.field === "path") && <label>Matches <select value={child.operator} onChange={(e) => replace(index, { ...child, operator: e.target.value as Condition["operator"] })}>
						<option value="exact">Is exactly</option>{child.field === "host" ? <><option value="domain">Is domain or subdomain</option><option value="subdomain">Is subdomain of</option><option value="wildcard">Matches wildcard</option></> : <><option value="directory">Is under directory</option><option value="prefix">Starts with</option></>}
					</select></label>}
					{child.field === "protocol" ? <label>Protocol <select value={child.value} onChange={(e) => replace(index, { ...child, value: e.target.value })}><option value="http">HTTP</option><option value="https">HTTPS</option></select></label> : child.field === "method" ? <>
						<label>Method <select value={METHODS.includes(String(child.value)) ? child.value : "custom"} onChange={(e) => replace(index, { ...child, value: e.target.value === "custom" ? "" : e.target.value })}>{METHODS.map(method => <option key={method} value={method}>{method}</option>)}<option value="custom">Custom</option></select></label>
						{!METHODS.includes(String(child.value)) && <label>Custom method <Input value={String(child.value)} onValueChange={value => replace(index, { ...child, value })} /></label>}
					</> : <label>{fieldLabels[child.field]} value <input className={styles.conditionValue} type={child.field === "port" ? "number" : "text"} min={child.field === "port" ? 1 : undefined} max={child.field === "port" ? 65535 : undefined} maxLength={child.field === "port" ? undefined : 4096} value={child.value} placeholder={child.field === "host" ? "api.example.com" : child.field === "path" ? "/api" : undefined} onChange={(e) => replace(index, { ...child, value: child.field === "port" ? Number(e.target.value) : e.target.value })} /></label>}
				</div>}
			{child.type === "condition" && policyError({ defaultAction: "deny", rules: [{ action: "allow", condition: { type: "group", operator: "and", children: [child] } }] }) && <p className={styles.policyError}>Check {fieldLabels[child.field]}: {policyError({ defaultAction: "deny", rules: [{ action: "allow", condition: { type: "group", operator: "and", children: [child] } }] })}</p>}
			<Button type="button" hierarchy="secondary" density="compact" onClick={() => onChange({ ...group, children: group.children.filter((_, i) => i !== index) })}>Remove {child.type} {index + 1}</Button>
		</div>)}
		<div className={styles.policyActions}>
			<Button type="button" hierarchy="secondary" density="compact" disabled={group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, newCondition()] })}>Add condition</Button>
			<Button type="button" hierarchy="secondary" density="compact" disabled={depth >= 4 || group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, newGroup()] })}>Add group</Button>
		</div>
	</fieldset>;
}

function GroupSummary({ group }: { group: Group }) {
	return <div className={styles.policyGroup}><strong>{group.operator === "and" ? "All — AND" : "Any — OR"}</strong><ul className={styles.policyList}>
		{group.children.map((child, index) => <li key={index}>{child.type === "group" ? <GroupSummary group={child} /> : <>{fieldLabels[child.field]} {operatorLabels[child.operator]} <code className={styles.path}>{String(child.value)}</code></>}</li>)}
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

export function NetworkPolicyPreview({ policy, saved }: { policy: Policy; saved: boolean }) {
	const [method, setMethod] = useState("GET");
	const [url, setUrl] = useState("");
	const [result, setResult] = useState<{ signature: string; decision?: ReturnType<typeof evaluatePolicy>; error?: string }>();
	const signature = JSON.stringify({ policy, method, url });
	const current = result?.signature === signature ? result : undefined;
	return <section className={styles.policyPreview} aria-label="Test network policy">
		<h4>Test policy</h4><p className={styles.description}>Tests {saved ? "saved" : "draft"} rules locally; no request is sent. DNS resolution, internal IP blocks and actual connection success are not tested. This does not predict how a server interprets paths or replaces its authorization.</p>
		<div className={styles.conditionRow}><label>Method <Input value={method} onValueChange={setMethod} placeholder="GET" /></label><label>URL <Input type="url" value={url} onValueChange={setUrl} placeholder="https://api.example.com/path" /></label><Button type="button" hierarchy="secondary" density="compact" onClick={() => {
			try { setResult({ signature, decision: previewDecision(policy, url, method) }); }
			catch (error) { setResult({ signature, error: error instanceof Error ? error.message : "Cannot evaluate policy" }); }
		}}>Evaluate</Button></div>
		{current?.error && <p className={styles.policyError} role="alert">{current.error}</p>}
		{current?.decision && <div role="status"><strong>{current.decision.action.toUpperCase()}</strong>{" — "}{current.decision.reason === "rule" && current.decision.ruleIndex !== undefined ? `Matched rule ${current.decision.ruleIndex + 1}${policy.rules[current.decision.ruleIndex]?.name ? ` — ${policy.rules[current.decision.ruleIndex].name}` : ""}` : current.decision.reason === "default" ? "No rule matched; default action applied." : "Invalid or ambiguous request; denied."}</div>}
	</section>;
}

export function NetworkPolicyEditor({ policy, disabled, onChange }: { policy: Policy; disabled: boolean; onChange: (policy: Policy) => void }) {
	const updateRule = (index: number, rule: Policy["rules"][number]) => onChange({ ...policy, rules: policy.rules.map((r, i) => i === index ? rule : r) });
	const move = (index: number, direction: number) => { const rules = [...policy.rules]; const target = index + direction; [rules[index], rules[target]] = [rules[target], rules[index]]; onChange({ ...policy, rules }); };
	const error = policyError(policy);
	return <section aria-label="Network policy" className={`${styles.section} ${styles.networkPolicy}`}>
		<h3 className={styles.sectionTitle}>Network policy</h3>
		<p className={styles.description}>Networking is enabled. HTTP(S) rules are checked in order; the first matching rule decides. Internal IP addresses remain blocked. Path rules are not a security boundary: URLs may be normalized before evaluation and server routing can differ. Use the destination server’s own authorization.</p>
		<p className={styles.description}>Host wildcards match any characters, including dots. Paths exclude queries. Ambiguous encoded paths are denied when path rules are used. Default ports are 80 and 443.</p>
		<label>Default action <select disabled={disabled} value={policy.defaultAction} onChange={(e) => onChange({ ...policy, defaultAction: e.target.value as Policy["defaultAction"] })}><option value="allow">Allow</option><option value="deny">Deny</option></select></label>
		<p className={styles.description}>Requests that match no rule will be <strong>{policy.defaultAction === "allow" ? "allowed" : "denied"}</strong>.</p>
		{policy.rules.length === 0 && <p className={styles.description}>No rules. The default action applies.</p>}
		{policy.rules.map((rule, index) => <fieldset className={styles.card} disabled={disabled} key={index}>
			<legend className={styles.cardTitle}>Rule {index + 1} · {rule.action.toUpperCase()}{rule.name ? ` · ${rule.name}` : ""}</legend>
			<div className={styles.conditionRow}><label>Action <select value={rule.action} onChange={(e) => updateRule(index, { ...rule, action: e.target.value as "allow" | "deny" })}><option value="allow">Allow</option><option value="deny">Deny</option></select></label>
			<label>Rule name (optional) <Input value={rule.name ?? ""} maxLength={100} onValueChange={name => { const {name: _, ...rest} = rule; updateRule(index, name ? { ...rest, name } : rest); }} /></label></div>
			<details open><summary>Edit conditions</summary><GroupEditor group={rule.condition} label="When" disabled={disabled} onChange={(condition) => updateRule(index, { ...rule, condition })} /></details>
			<div className={styles.policyActions}><Button type="button" hierarchy="secondary" density="compact" disabled={index === 0} onClick={() => move(index, -1)}>Move rule {index + 1} up</Button><Button type="button" hierarchy="secondary" density="compact" disabled={index === policy.rules.length - 1} onClick={() => move(index, 1)}>Move rule {index + 1} down</Button><Button type="button" hierarchy="secondary" density="compact" disabled={policy.rules.length >= 256} onClick={() => onChange({ ...policy, rules: [...policy.rules.slice(0, index + 1), structuredClone(rule), ...policy.rules.slice(index + 1)] })}>Duplicate rule {index + 1}</Button><Button type="button" hierarchy="secondary" density="compact" onClick={() => onChange({ ...policy, rules: policy.rules.filter((_, i) => i !== index) })}>Remove rule {index + 1}</Button></div>
		</fieldset>)}
		<Button type="button" hierarchy="secondary" density="compact" disabled={disabled || policy.rules.length >= 256} onClick={() => onChange({ ...policy, rules: [...policy.rules, { action: "allow", condition: newGroup() }] })}>Add rule</Button>
		{error && <p className={styles.policyError} role="alert">{error}</p>}
		<p><strong>{policy.defaultAction.toUpperCase()}</strong> all other requests.</p>
		<NetworkPolicyPreview policy={policy} saved={false} />
	</section>;
}

function SavedNetworkPolicy({ policy }: { policy: Policy }) {
	return <section className={`${styles.section} ${styles.networkPolicy}`} aria-label="Saved network policy">
		<h3 className={styles.sectionTitle}>Network policy · Read only</h3><p className={styles.description}>Rules are checked in order; first match wins. Editing requires permission and a stopped VM.</p>
		{policy.rules.length === 0 && <p>No rules.</p>}
		{policy.rules.map((rule, index) => <article className={styles.card} key={index}><h4>Rule {index + 1} · {rule.action.toUpperCase()}{rule.name ? ` · ${rule.name}` : ""}</h4><GroupSummary group={rule.condition} /></article>)}
		<p><strong>{policy.defaultAction.toUpperCase()}</strong> all other requests.</p>
		<NetworkPolicyPreview policy={policy} saved />
	</section>;
}

type FieldsProps = { draft: Draft; setDraft: (draft: Draft) => void; disabled: boolean };
export function Fields({ draft, setDraft, disabled }: FieldsProps) {
	const nextMount = useRef(Math.max(-1, ...draft.mounts.map((row) => row.id)) + 1);
	const nextEnv = useRef(Math.max(-1, ...draft.env.map((row) => row.id)) + 1);
	const changeMount = (id: number, patch: Partial<Mount>) =>
		setDraft({ ...draft, mounts: draft.mounts.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
	const changeEnv = (id: number, patch: Partial<Env>) =>
		setDraft({ ...draft, env: draft.env.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
	return (
		<Stack className={styles.page} align="stretch" gap="medium" data-gondolin-fields>
			<section className={styles.section} aria-label="Resources">
				<Stack align="stretch" gap="medium">
					<div className={styles.sectionHeader}>
						<h3 className={styles.sectionTitle}>Resources</h3>
						<p className={styles.description}>Set the resources available to this local VM.</p>
					</div>
					<div className={styles.resourceGrid}>
						<Field.Root>
							<Field.Label>Memory</Field.Label>
							<Input
								value={draft.memory}
								disabled={disabled}
								placeholder="1G"
								onValueChange={(memory: string) => setDraft({ ...draft, memory })}
							/>
							<Field.Description>For example, 1G or 512M.</Field.Description>
						</Field.Root>
						<Field.Root>
							<Field.Label>CPUs</Field.Label>
							<Input
								value={draft.cpus}
								disabled={disabled}
								inputMode="numeric"
								onValueChange={(cpus: string) => setDraft({ ...draft, cpus })}
							/>
							<Field.Description>Between 1 and 128.</Field.Description>
						</Field.Root>
					</div>
				</Stack>
			</section>
			<NetworkPolicyEditor policy={draft.networkPolicy} disabled={disabled} onChange={(networkPolicy) => setDraft({ ...draft, networkPolicy })} />
			<section className={styles.section} aria-label="Shared folders">
				<Stack align="stretch" gap="small">
					<div className={styles.sectionHeader}>
						<h3 className={styles.sectionTitle}>Shared folders</h3>
						<p className={styles.description}>
							Choose which host folders appear inside the VM. Changes to writable folders affect the host
							directly.
						</p>
					</div>
					{draft.mounts.length === 0 ? (
						<div className={styles.card}>
							<p className={styles.description}>
								No host folders shared. Files stored only in the VM may be lost when it stops.
							</p>
						</div>
					) : null}
					{draft.mounts.map((row, index) => (
						<fieldset className={styles.card} key={row.id} disabled={disabled}>
							<legend className={styles.cardTitle}>Folder {index + 1}</legend>
							<p className={styles.description}>
								Host <code className={styles.path}>{row.host || "Not set"}</code> → VM{" "}
								<code className={styles.path}>{row.guest || "Not set"}</code> ·{" "}
								{row.readOnly ? "Read-only" : "Read/write"}
							</p>
							<Stack align="stretch" gap="small">
								<div className={styles.mountGrid}>
									<Field.Root>
										<Field.Label>Host folder</Field.Label>
										<Input
											value={row.host}
											placeholder="/data/project"
											disabled={disabled}
											onValueChange={(host: string) => changeMount(row.id, { host })}
										/>
										<Field.Description>Absolute path on the Pi Roam server.</Field.Description>
									</Field.Root>
									<Field.Root>
										<Field.Label>VM folder</Field.Label>
										<Input
											value={row.guest}
											placeholder="/workspace"
											disabled={disabled}
											onValueChange={(guest: string) => changeMount(row.id, { guest })}
										/>
										<Field.Description>Absolute path where the folder appears in the VM.</Field.Description>
									</Field.Root>
								</div>
								<label>
									<input
										type="checkbox"
										checked={row.readOnly}
										disabled={disabled}
										onChange={(e) => changeMount(row.id, { readOnly: e.target.checked })}
									/>{" "}
									Read-only
								</label>
								<Button
									type="button"
									hierarchy="tertiary"
									disabled={disabled}
									onClick={() => setDraft({ ...draft, mounts: draft.mounts.filter((m) => m.id !== row.id) })}
								>
									Remove folder {index + 1}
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
									{ id: nextMount.current++, host: "", guest: "/workspace", readOnly: true },
								],
							})
						}
					>
						Add shared folder
					</Button>
					<p className={styles.description}>
						After starting the VM, choose Change location… in a session and select its VM folder.
					</p>
				</Stack>
			</section>
			<details className={styles.advanced}>
				<summary>Advanced settings</summary>
				<Stack className={styles.advancedBody} align="stretch" gap="small">
					<Field.Root>
						<Field.Label>Image</Field.Label>
						<Input
							value={draft.image}
							disabled={disabled}
							placeholder="Gondolin default"
							onValueChange={(image: string) => setDraft({ ...draft, image })}
						/>
					</Field.Root>
					<label>
						VM backend{" "}
						<select
							value={draft.vmm}
							disabled={disabled}
							onChange={(e) => setDraft({ ...draft, vmm: e.target.value })}
						>
							<option value="">Default</option>
							<option value="qemu">QEMU</option>
							<option value="krun">krun</option>
							<option value="firecracker">Firecracker</option>
						</select>
					</label>
					<label>
						Root filesystem mode{" "}
						<select
							value={draft.rootfsMode}
							disabled={disabled}
							onChange={(e) => setDraft({ ...draft, rootfsMode: e.target.value })}
						>
							<option value="">Default</option>
							<option value="memory">Memory</option>
							<option value="cow">Copy-on-write</option>
							<option value="readonly">Read only</option>
						</select>
					</label>
					<Field.Root>
						<Field.Label>Root filesystem minimum size</Field.Label>
						<Input
							value={draft.rootfsSize}
							placeholder="Default"
							disabled={disabled}
							onValueChange={(rootfsSize: string) => setDraft({ ...draft, rootfsSize })}
						/>
						<Field.Description>For example, 10G.</Field.Description>
					</Field.Root>
					<Field.Root>
						<Field.Label>Startup timeout in milliseconds</Field.Label>
						<Input
							value={draft.startTimeoutMs}
							placeholder="Default"
							disabled={disabled}
							inputMode="numeric"
							onValueChange={(startTimeoutMs: string) => setDraft({ ...draft, startTimeoutMs })}
						/>
					</Field.Root>
					<h4>Guest environment</h4>
					<Text>Values are stored in ordinary settings, not a secret vault. Do not enter credentials.</Text>
					{draft.env.map((row, index) => (
						<fieldset className={styles.card} key={row.id} disabled={disabled}>
							<legend className={styles.cardTitle}>Variable {index + 1}</legend>
							<Stack align="stretch" gap="small">
								<Field.Root>
									<Field.Label>Name</Field.Label>
									<Input
										value={row.name}
										disabled={disabled}
										placeholder="LANG"
										onValueChange={(name: string) => changeEnv(row.id, { name })}
									/>
								</Field.Root>
								<Field.Root>
									<Field.Label>Value</Field.Label>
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
									Remove variable {index + 1}
								</Button>
							</Stack>
						</fieldset>
					))}
					<Button
						type="button"
						hierarchy="secondary"
						disabled={disabled}
						onClick={() =>
							setDraft({ ...draft, env: [...draft.env, { id: nextEnv.current++, name: "", value: "" }] })
						}
					>
						Add variable
					</Button>
				</Stack>
			</details>
			{errorOf(draft) ? <ErrorLine text={errorOf(draft)} /> : null}
		</Stack>
	);
}
function LocalMake(props: MakeProps<LocalConfig>) {
	const me = useMe();
	const { t } = useMessages(messages);
	return me?.kind === "person" && me.owner ? <OwnerMake {...props} /> : <Text>{t("ownerOnly")}</Text>;
}
function OwnerMake({ onState, blocked }: MakeProps<LocalConfig>) {
	const [draft, setDraft] = useState(() => draftOf(DEFAULT_CONFIG));
	useMakeState(onState, () => {
		const config = configOf(draft);
		return config === undefined
			? { kind: "missing", line: errorOf(draft) ?? "Enter valid settings." }
			: { kind: "ready", input: config };
	}, [draft]);
	return <Fields draft={draft} setDraft={setDraft} disabled={blocked} />;
}
type VmState = "stopped" | "starting" | "running" | "stopping" | "error" | "unknown" | "stop_failed";

/** Unknown or transitional state always fails closed. */
export function settingsEnabled(state: VmState | undefined, canEdit: boolean, pending: boolean): boolean {
	return state === "stopped" && canEdit && !pending;
}

/** Controls are separate from the form so a running VM can never be edited from this screen. */
export function LifecycleControls({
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
	state: VmState | undefined;
	pending: boolean;
	canEdit: boolean;
	dirty: boolean;
	confirming: boolean;
	mounts: NonNullable<LocalConfig["mounts"]>;
	onStart: () => void;
	onAskStop: () => void;
	onCancelStop: () => void;
	onStop: () => void;
}) {
	return (
		<section className={styles.card} aria-label="VM status">
			<h3 className={styles.statusTitle}>VM status</h3>
			{state === undefined ? <Text>Loading VM status…</Text> : null}
			{state === "stopped" ? (
				<Stack align="start" gap="small">
					<Text>Stopped. Settings can be changed. The VM will not start until you start it.</Text>
					{canEdit && dirty ? <Text>Save your settings before starting the VM.</Text> : null}
					{canEdit ? (
						<Button type="button" disabled={pending || dirty} onClick={onStart}>
							Start VM
						</Button>
					) : null}
				</Stack>
			) : null}
			{state === "starting" ? <Text>Starting VM… Settings cannot be changed.</Text> : null}
			{state === "stopping" ? <Text>Stopping VM… Settings cannot be changed.</Text> : null}
			{state === "unknown" || state === "stop_failed" ? (
			<Stack align="start" gap="small">
				<Text>{state === "unknown" ? "VM status is unknown. It may still be running; Pi Roam will recheck automatically." : "Failed to stop the VM. It may still be running."} Settings remain locked until shutdown is confirmed.</Text>
				{canEdit ? <Button type="button" disabled={pending} pending={pending} onClick={onStop}>Retry stop</Button> : null}
			</Stack>
			) : null}
			{state === "error" ? (
				<Text>
					VM status is uncertain. Settings cannot be changed. Check the Gondolin process and Pi Roam logs before
					recovering.
				</Text>
			) : null}
			{state === "running" ? (
				<Stack align="start" gap="small">
					<Text>Running. Stop the VM before changing settings.</Text>
					{canEdit && !confirming ? (
						<Button type="button" disabled={pending} onClick={onAskStop}>
							Stop VM
						</Button>
					) : null}
					{canEdit && confirming ? (
						<section className={styles.confirm} aria-label="Confirm VM stop">
							<Text>Stopping disconnects sessions and ends programs running in this VM.</Text>
							<Text>
								Files stored only inside the VM may be lost. They are not saved automatically. Before stopping,
								copy anything you need to a writable mounted folder or download it.
							</Text>
							<h4>Configured host folders</h4>
							{mounts.length === 0 ? (
								<Text>
									No host folders are mounted. Files inside the VM are not automatically saved to the host.
								</Text>
							) : (
								<>
									<Text>
										These folders are on the host and remain there after stopping. Writable mounts change host
										files directly, including deletions. A mount is not a backup.
									</Text>
									<ul className={styles.mountSummary}>
										{mounts.map((mount) => (
											<li key={mount.guest}>
												VM <code className={styles.path}>{mount.guest}</code> → host{" "}
												<code className={styles.path}>{mount.host}</code> (
												{mount.readOnly ? "read-only" : "read/write"})
											</li>
										))}
									</ul>
								</>
							)}
							<Stack direction="row" gap="small" wrap="wrap">
								<Button type="button" hierarchy="tertiary" disabled={pending} onClick={onCancelStop}>
									Cancel
								</Button>
								<Button type="button" disabled={pending} pending={pending} onClick={onStop}>
									Stop VM
								</Button>
							</Stack>
						</section>
					) : null}
				</Stack>
			) : null}
		</section>
	);
}

/** A concise view of the active settings while editing is locked. */
export function SavedSummary({ config }: { config: LocalConfig }) {
	const mounts = config.mounts ?? [];
	return (
		<Stack className={styles.page} align="stretch" gap="medium">
			<section className={styles.section} aria-label="Current configuration">
				<div className={styles.sectionHeader}>
					<h3 className={styles.sectionTitle}>Current configuration</h3>
					<p className={styles.description}>Settings can be edited by an editor while the VM is stopped.</p>
				</div>
				<div className={styles.resourceGrid}>
					<div className={styles.card}>
						<p className={styles.description}>Memory</p>
						<p className={styles.cardTitle}>{config.memory}</p>
					</div>
					<div className={styles.card}>
						<p className={styles.description}>CPUs</p>
						<p className={styles.cardTitle}>{config.cpus}</p>
					</div>
					<div className={styles.card}>
						<p className={styles.description}>Network</p>
						<p className={styles.cardTitle}>Enabled · default {config.networkPolicy.defaultAction}</p>
					</div>
				</div>
			</section>
			<SavedNetworkPolicy policy={config.networkPolicy as Policy} />
			<section className={styles.section} aria-label="Shared folders">
				<div className={styles.sectionHeader}>
					<h3 className={styles.sectionTitle}>Shared folders</h3>
					<p className={styles.description}>Host folders available inside this VM.</p>
				</div>
				{mounts.length ? (
					mounts.map((mount) => (
						<div className={styles.card} key={mount.guest}>
							<div className={styles.cardHeader}>
								<p className={styles.cardTitle}>
									<code className={styles.path}>{mount.guest}</code>
								</p>
								<span className={styles.description}>{mount.readOnly ? "Read-only" : "Read/write"}</span>
							</div>
							<p className={styles.description}>
								Host <code className={styles.path}>{mount.host}</code>
							</p>
						</div>
					))
				) : (
					<div className={styles.card}>
						<p className={styles.description}>
							No host folders shared. VM-only files may be lost when the VM stops.
						</p>
					</div>
				)}
			</section>
			<details className={styles.advanced}>
				<summary>Advanced settings</summary>
				<div className={styles.advancedBody}>
					<p className={styles.description}>
						Image: {config.image ?? "Gondolin default"} · Backend: {config.vmm ?? "Default"}
					</p>
					<p className={styles.description}>
						Root filesystem: {config.rootfs?.mode ?? "Default"}
						{config.rootfs?.size !== undefined ? ` · ${config.rootfs.size}` : ""}
					</p>
					<p className={styles.description}>
						Network rules: {config.networkPolicy.rules.length} · Environment variables: {Object.keys(config.env ?? {}).length}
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
function SettingsForm({
	held,
	current,
	state,
	readOnly,
}: Pick<ThingSettingsProps<typeof GondolinMachine>, "held" | "readOnly"> & {
	current: LocalConfig;
	state: VmState | undefined;
}) {
	const [draft, setDraft] = useState(() => draftOf(current));
	const [confirming, setConfirming] = useState(false);
	const action = useAction(held);
	const edit = readOnly ? undefined : held.can.edit;
	const config = configOf(draft);
	const unchanged = JSON.stringify(config) === JSON.stringify(configOf(draftOf(current)));
	return (
		<Stack align="stretch" gap="small">
			<LifecycleControls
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
				onStop={() => {
					if (edit)
						void action
							.run((ctx) => edit.stop(ctx))
							.then((result) => {
								if (result.kind === "done") setConfirming(false);
							});
				}}
			/>
			{state === "stopped" && edit !== undefined ? (
				<Fields draft={draft} setDraft={setDraft} disabled={!settingsEnabled(state, true, action.pending)} />
			) : (
				<SavedSummary config={current} />
			)}
			{edit ? (
				<Stack direction="row" gap="small" wrap="wrap">
					<Button
						type="button"
						disabled={!settingsEnabled(state, true, action.pending) || config === undefined || unchanged}
						pending={action.pending}
						onClick={() => {
							if (config !== undefined) void action.run((ctx) => edit.configure(config, ctx));
						}}
					>
						Save settings
					</Button>
					<Button
						type="button"
						hierarchy="tertiary"
						disabled={!settingsEnabled(state, true, action.pending) || unchanged}
						onClick={() => setDraft(draftOf(current))}
					>
						Discard changes
					</Button>
				</Stack>
			) : null}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
