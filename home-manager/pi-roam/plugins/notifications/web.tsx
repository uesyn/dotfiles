import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, PAGE_SIGN_IN_STORAGE, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ConfirmSheet,
	ErrorLine,
	ValueRow,
	InputRow,
	PiSettings,
	RowSheet,
	useMe,
	useMessages,
	RowList,
	RowNote,
	SwitchRow,
	SettingsIcon,
	useRolePlaces,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { useDeviceWay } from "@earendil-works/pi-roam/v1/web/chrome";
import { AddToHomeScreen } from "@earendil-works/pi-roam/v1/web/sign-in";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { challenge, delay, fingerprint, pushWorkers } from "./pairing.ts";
import { settingsQueue } from "./settings.ts";
import { scope, api } from "./contract.ts";
import { notificationsPlugin as p } from "./plugin.ts";
import { validSubject, type Preferences } from "./policy.ts";
import { messages, pluginTexts } from "./messages.ts";

type Notice = ReturnType<typeof messages.message>;
class NotificationError extends Error {
	readonly notice: Notice;
	constructor(notice: Notice) {
		super(notice.key);
		this.notice = notice;
	}
}
type Status = {
	needsMigration?: boolean;
	configured: boolean;
	prefs: Preferences;
	devices: { id: string; label: string; current: boolean; fingerprint: string }[];
};
function useLifetime() {
	const lifetime = useRef<AbortSignal | null>(null);
	useLayoutEffect(() => {
		const controller = new AbortController();
		lifetime.current = controller.signal;
		return () => controller.abort();
	}, []);
	return lifetime;
}
async function call(
	signal: AbortSignal | null,
	action: string,
	fields: object = {},
	token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE),
) {
	if (!token) throw new NotificationError(messages.message("signIn"));
	const response = await fetch(api, {
		signal,
		method: "POST",
		redirect: "error",
		headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
		body: JSON.stringify({ action, ...fields }),
	});
	if (!response.ok) throw new NotificationError(messages.message("refused"));
	const data = await response.json();
	if (data.ok === false) throw new NotificationError(messages.message("failed"));
	return data;
}
// The PushManager belongs to the browser profile, not a sign-in. All tabs
// must serialize subscription changes, including the proof round trip.
function exclusive<T>(signal: AbortSignal, task: () => Promise<T>) {
	return navigator.locks.request(scope, { signal }, task);
}
// The worker needs the browser's physical prefix, not currentAddress()'s logical route.
function workers() {
	return pushWorkers(navigator.serviceWorker, scope, location.pathname);
}
const settings = settingsQueue();
function change(action: "prefs" | "save-contact" | "remove", fields: object, localFingerprint?: string) {
	// Never pick up a different sign-in while waiting for a write or the browser lock.
	const token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE);
	const send = () => call(null, action, fields, token);
	return settings.write(() => {
		if (!localFingerprint) return send();
		return navigator.locks.request(scope, async () => {
			await send();
			await workers().remove(localFingerprint);
		});
	});
}
type Replacement = { reg: ServiceWorkerRegistration; key: string; previous: string };
async function enable(signal: AbortSignal, ask: (replacement: Replacement) => void) {
	if ((await Notification.requestPermission()) !== "granted")
		throw new NotificationError(messages.message("permission"));
	const { key } = await call(signal, "key");
	return exclusive(signal, async () => {
		const reg = await workers().register();
		for (let i = 0; reg.active?.state !== "activated" && i < 100; i++) await delay(100, signal);
		if (reg.active?.state !== "activated") throw new NotificationError(messages.message("workerFailed"));
		const existing = await reg.pushManager.getSubscription();
		if (existing) {
			const previous = await fingerprint(existing);
			signal.throwIfAborted();
			ask({ reg, key, previous });
			return false;
		}
		await pair(signal, reg, key);
	});
}
async function replace(signal: AbortSignal, { reg, key, previous }: Replacement) {
	// Another tab may have switched subscriptions while the sheet was open.
	const existing = await reg.pushManager.getSubscription();
	if (!existing || (await fingerprint(existing)) !== previous)
		throw new NotificationError(messages.message("changed"));
	signal.throwIfAborted();
	if (!(await existing.unsubscribe()))
		throw new NotificationError(messages.message("changed"));
	// Chromium can finish unsubscribe() before provider-side retirement settles.
	// A replacement started immediately afterwards sometimes receives HTTP 410.
	await delay(3000, signal);
	await pair(signal, reg, key);
}
async function pair(signal: AbortSignal, reg: ServiceWorkerRegistration, key: string) {
	signal.throwIfAborted();
	const subscription = await reg.pushManager.subscribe({ applicationServerKey: key, userVisibleOnly: true });
	// A lost reply is not proof of failure. Leave the subscription intact;
	// replacement requires explicit confirmation on the next attempt.
	const proof = await challenge(
		navigator.serviceWorker,
		reg,
		(request) => call(request, "pair", { subscription }),
		signal,
		new NotificationError(messages.message("timeout")),
	);
	await workers().confirm(() => call(signal, "confirm", { subscription, challenge: proof }));
}
function Notifications() {
	const { t } = useMessages(messages);
	const lifetime = useLifetime();
	const [replacement, ask] = useState<Replacement>();
	const [status, set] = useState<Status>(),
		[busy, pending] = useState(false),
		[notice, say] = useState<{ message: Notice; error?: boolean; recovery?: boolean }>();
	const text = notice && (
		<>
			{notice.error ? <ErrorLine text={t.render(notice.message)} /> : t.render(notice.message)}
			{notice.recovery && <p>{t("recovery")}</p>}
		</>
	);
	const places = useRolePlaces(PI_WORKSPACE, { containers: true });
	const way = useDeviceWay();
	const supported =
		"Notification" in window && "PushManager" in window && "serviceWorker" in navigator && !!navigator.locks;
	async function run(task: (signal: AbortSignal) => Promise<unknown>, success?: Notice, recovery = false) {
		const signal = lifetime.current;
		if (!signal || signal.aborted) return;
		pending(true);
		say(undefined);
		try {
			if ((await task(signal)) === false) return;
			const result = await settings.read(signal, async (s) => {
				const status: Status = await call(s, "status");
				const current = status.devices.find((d) => d.current);
				if (supported && current && (await workers().needsMigration(current.fingerprint)))
					status.needsMigration = true;
				return status;
			});
			signal.throwIfAborted();
			set(result);
			if (success) say({ message: success });
		} catch (e) {
			if (signal.aborted) return;
			say({
				message: e instanceof NotificationError ? e.notice : messages.message("unavailable"),
				error: true,
				recovery,
			});
		} finally {
			if (!signal.aborted) pending(false);
		}
	}
	useEffect(() => {
		void run(async () => {});
	}, []);
	if (!status)
		return (
			<Stack gap="small">
				{text || <RowNote>{t("loading")}</RowNote>}
				{notice && <Button onClick={() => void run(async () => {})}>{t("retry")}</Button>}
			</Stack>
		);
	const { prefs, devices } = status;
	const current = !status.needsMigration && devices.some((d) => d.current);
	const update = (
		patch: Partial<Omit<Preferences, "projects">> & { project?: { id: string; selected: boolean } },
	) => void run(() => change("prefs", { patch }));
	return (
		<Stack gap="medium" align="stretch">
			<RowNote>{t("privacy")}</RowNote>
			{way === "iphone" ? (
				<>
					<RowNote>{t("installForPush")}</RowNote>
					<AddToHomeScreen />
				</>
			) : !supported ? (
				<RowNote>{t("unsupported")}</RowNote>
			) : !status.configured ? (
				<RowNote>{t("disabled")}</RowNote>
			) : (
				<Button
					disabled={busy}
					onClick={() =>
						void run(
							(signal) => (current ? call(signal, "test") : enable(signal, ask)),
							current ? messages.message("accepted") : messages.message("enabled"),
						)
					}
				>
					{current ? t("test") : busy ? t("wait") : t("enable")}
				</Button>
			)}
			{replacement && (
				<ConfirmSheet
					title={t("replaceTitle")}
					text={t("replaceBody")}
					act={t("replace")}
					onClose={() => ask(undefined)}
					onConfirm={() =>
						run(
							(signal) => exclusive(signal, () => replace(signal, replacement)),
							messages.message("enabled"),
							true,
						)
					}
				/>
			)}
			{notice && <div aria-live="polite">{text}</div>}
			{devices.map((d) => (
				<Button
					key={d.id}
					hierarchy="secondary"
					disabled={busy}
					onClick={() =>
						void run(() => change("remove", { id: d.id }, d.current && supported ? d.fingerprint : undefined))
					}
				>
					{t("remove", d.current ? t("current") : d.label || t("other"))}
				</Button>
			))}
			<RowNote>{t("applies")}</RowNote>
			<RowList>
				<SwitchRow
					label={t("complete")}
					checked={prefs.complete}
					disabled={busy}
					onChange={(complete) => update({ complete })}
				/>
				<SwitchRow
					label={t("runFailed")}
					checked={prefs.failed}
					disabled={busy}
					onChange={(failed) => update({ failed })}
				/>
				<SwitchRow
					label={t("all")}
					description={t("future")}
					checked={prefs.all}
					disabled={busy}
					onChange={(all) => update({ all })}
				/>
				{!prefs.all &&
					places.kind === "ready" &&
					places.rows
						.filter((r) => r.kind === Project.name)
						.map((r) => (
							<SwitchRow
								key={r.workspace}
								label={r.name}
								checked={prefs.projects.includes(r.workspace)}
								disabled={busy}
								onChange={(selected) => update({ project: { id: r.workspace, selected } })}
							/>
						))}
			</RowList>
		</Stack>
	);
}
function ContactForm({ close }: { close: () => void }) {
	const { t } = useMessages(messages);
	const lifetime = useLifetime();
	const [current, set] = useState<{ subject: string; locked: boolean; open: boolean }>();
	const [draft, edit] = useState(""),
		[error, say] = useState<Notice>(),
		[busy, pending] = useState(false);
	function loadContact() {
		const signal = lifetime.current!;
		say(undefined);
		void settings
			.read(signal, (s) => call(s, "contact"))
			.then((data) => {
				if (!signal.aborted) {
					set(data);
					edit(data.subject);
				}
			})
			.catch(() => {
				if (!signal.aborted) say(messages.message("readFailed"));
			});
	}
	useEffect(loadContact, []);
	const subject = draft.trim();
	const valid = validSubject(subject);
	const fixed = current?.locked || !current?.open;
	async function save() {
		const signal = lifetime.current!;
		if (signal.aborted) return;
		pending(true);
		say(undefined);
		try {
			await change("save-contact", { subject, expected: current?.subject });
			if (!signal.aborted) close();
		} catch {
			if (!signal.aborted) say(messages.message("saveFailed"));
		} finally {
			if (!signal.aborted) pending(false);
		}
	}
	return (
		<Stack gap="small" align="stretch">
			<RowNote>{t("contactInfo")}</RowNote>
			{!current && !error && <RowNote>{t("loadingContact")}</RowNote>}
			{current && (
				<>
					<RowList>
						{fixed ? (
							<RowNote>{current.subject || t("off")}</RowNote>
						) : (
							<InputRow label={t("contact")} value={draft} placeholder={t("placeholder")} onChange={edit} />
						)}
					</RowList>
					<RowNote>
						{fixed
							? t("managed")
							: !valid
								? t("invalid")
								: t("clear")}
					</RowNote>
					{!fixed && (
						<Button
							disabled={!valid || current.subject === subject || busy}
							pending={busy}
							onClick={() => void save()}
						>
							{subject || !current.subject ? t("save") : t("disable")}
						</Button>
					)}
				</>
			)}
			{error && <ErrorLine text={t.render(error)} />}
			{!current && error && <Button onClick={loadContact}>{t("retry")}</Button>}
		</Stack>
	);
}
function ServiceRow() {
	const { t } = useMessages(messages);
	const me = useMe();
	const [open, show] = useState(false);
	if (me?.kind !== "person" || !me.owner) return null;
	const close = () => show(false);
	return (
		<>
			<ValueRow Icon={SettingsIcon} label={t("webPush")} onChoose={() => show(true)} />
			{open && (
				<RowSheet title={t("webPush")} Icon={SettingsIcon} line={null} onClose={close}>
					{() => <ContactForm close={close} />}
				</RowSheet>
			)}
		</>
	);
}
export default defineFacet((_, self) => {
	self.contribute(PiSettings, [{ slot: "this-pi", part: p.id("push-contact"), order: 12, component: ServiceRow }]);
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	preferenceSection(self, {
		name: "notifications",
		title: messages.message("title"),
		icon: SettingsIcon,
		component: Notifications,
	});
});
