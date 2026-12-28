import { useEffect, useState } from "react";
import { Button, Stack } from "@earendil-works/elanor-react";
import { bool, defineFacet, PAGE_SIGN_IN_STORAGE, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ConfirmSheet,
	ValueRow,
	InputRow,
	PiSettings,
	RowSheet,
	useMe,
	plugin,
	usePageSlot,
	pageHold,
	RowList,
	RowNote,
	SwitchRow,
	SettingsIcon,
	useRolePlaces,
} from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { p, scope, api } from "./contract.ts";
import { validSubject, type Preferences } from "./policy.ts";
const messages = p.messages({ en: { title: "Notifications" } });
type Status = {
	configured: boolean;
	prefs: Preferences;
	devices: { id: string; label: string; current: boolean; fingerprint: string }[];
};
async function call(action: string, fields: object = {}) {
	const token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE);
	if (!token) throw Error("Sign in again.");
	const response = await fetch(api, {
		method: "POST",
		redirect: "error",
		headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
		body: JSON.stringify({ action, ...fields }),
	});
	if (!response.ok) throw Error("Request refused.");
	const data = await response.json();
	if (data.ok === false)
		throw Error("Request failed. Check the connection, vault and push service, then try again later.");
	return data;
}
// A short lease, scoped to the authenticated login, not the whole person.
// Only report the focused workspace after this browser has opted in.
const Active = plugin(p.name).pageSlot("active", { initial: false, stored: { version: 1, schema: bool() } });
function Foreground() {
	const [active] = usePageSlot(Active);
	useEffect(() => {
		if (!active) return;
		let last = "",
			at = 0;
		function update() {
			const path = location.pathname;
			const session =
				document.hasFocus() && !document.hidden && /^\/w\/(?:[0-9a-f-]{36}\/)+[0-9a-f-]{36}$/.test(path)
					? path.split("/").at(-1)!
					: "";
			if (last === session && (!session || Date.now() - at < 9000)) return;
			last = session;
			at = Date.now();
			void call("visible", { session }).catch(() => {});
		}
		const timer = setInterval(update, 2000);
		window.addEventListener("focus", update);
		window.addEventListener("blur", update);
		document.addEventListener("visibilitychange", update);
		update();
		return () => {
			clearInterval(timer);
			window.removeEventListener("focus", update);
			window.removeEventListener("blur", update);
			document.removeEventListener("visibilitychange", update);
		};
	}, [active]);
	return null;
}
// The PushManager belongs to the browser profile, not a sign-in. All tabs
// must serialize subscription changes, including the proof round trip.
function exclusive<T>(task: () => Promise<T>) {
	return navigator.locks.request(scope, task);
}
async function fingerprint(subscription: PushSubscription) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subscription.endpoint));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
type Replacement = { reg: ServiceWorkerRegistration; key: string; previous: string };
async function enable(ask: (replacement: Replacement) => void) {
	if ((await Notification.requestPermission()) !== "granted")
		throw Error("Allow notifications in browser settings.");
	const { key } = await call("key");
	const reg = await navigator.serviceWorker.register(scope + "sw.js", { scope });
	for (let i = 0; reg.active?.state !== "activated" && i < 100; i++) await new Promise((f) => setTimeout(f, 100));
	if (reg.active?.state !== "activated") throw Error("Push worker did not start.");
	return exclusive(async () => {
		const existing = await reg.pushManager.getSubscription();
		if (existing) {
			ask({ reg, key, previous: await fingerprint(existing) });
			return false;
		}
		await pair(reg, key);
	});
}
async function replace({ reg, key, previous }: Replacement) {
	// Another tab may have switched subscriptions while the sheet was open.
	const existing = await reg.pushManager.getSubscription();
	if (!existing || (await fingerprint(existing)) !== previous || !(await existing.unsubscribe()))
		throw Error("The browser subscription changed or could not be removed. Reopen Notifications and try again.");
	// Chromium can finish unsubscribe() before provider-side retirement settles.
	// A replacement started immediately afterwards sometimes receives HTTP 410.
	await new Promise((resolve) => setTimeout(resolve, 3000));
	await pair(reg, key);
}
async function pair(reg: ServiceWorkerRegistration, key: string) {
	const subscription = await reg.pushManager.subscribe({ applicationServerKey: key, userVisibleOnly: true });
	const abort = new AbortController();
	try {
		const proof = new Promise<string>((resolve) =>
			navigator.serviceWorker.addEventListener(
				"message",
				(e) => {
					if (e.source === reg.active && e.data?.type === "pair" && typeof e.data.challenge === "string")
						resolve(e.data.challenge);
				},
				{ signal: abort.signal },
			),
		);
		await call("pair", { subscription });
		const challenge = await Promise.race([
			proof,
			new Promise<never>((_, reject) => {
				const timer = setTimeout(
					() => reject(Error("No confirmation received. Keep this page open and try again.")),
					45000,
				);
				abort.signal.addEventListener("abort", () => clearTimeout(timer));
			}),
		]);
		await call("confirm", { subscription, challenge });
	} finally {
		// A lost reply is not proof that confirmation failed. Leave the subscription
		// intact; replacement requires an explicit confirmation on the next attempt.
		abort.abort();
	}
}
function Notifications() {
	const [, setActive] = usePageSlot(Active);
	const [replacement, ask] = useState<Replacement>();
	const [status, set] = useState<Status>(),
		[busy, pending] = useState(false),
		[notice, say] = useState("");
	const places = useRolePlaces(PI_WORKSPACE, { containers: true });
	const supported =
		"Notification" in window && "PushManager" in window && "serviceWorker" in navigator && !!navigator.locks;
	async function run(task: () => Promise<unknown>, success = "", recovery = "") {
		pending(true);
		say("");
		try {
			if ((await task()) === false) return;
			const result: Status = await call("status");
			set(result);
			setActive(result.devices.some((d) => d.current));
			say(success);
		} catch (e) {
			say((e instanceof Error ? e.message : "Notification settings unavailable.") + recovery);
		} finally {
			pending(false);
		}
	}
	useEffect(() => {
		void run(async () => {});
	}, []);
	if (!status)
		return (
			<Stack gap="small">
				<RowNote>{notice || "Loading notifications…"}</RowNote>
				{notice && <Button onClick={() => void run(async () => {})}>Retry</Button>}
			</Stack>
		);
	const { prefs, devices } = status;
	const current = devices.find((d) => d.current);
	const update = (
		patch: Partial<Omit<Preferences, "projects">> & { project?: { id: string; selected: boolean } },
	) => void run(() => call("prefs", { patch }));
	return (
		<Stack gap="medium" align="stretch">
			<RowNote>
				Web Push uses your browser provider. Only a generic update is sent, not the conversation. Keep this page
				open until the confirmation notification arrives.
			</RowNote>
			{!supported ? (
				<RowNote>
					Use HTTPS and a supported browser. On iOS, add Pi Roam to the Home Screen and open it there.
				</RowNote>
			) : !status.configured ? (
				<RowNote>Web Push is off. A Pi owner can configure it in Global settings → This Pi → Web Push.</RowNote>
			) : (
				<Button
					disabled={busy}
					onClick={() =>
						void run(
							current ? () => call("test") : () => enable(ask),
							current ? "Test accepted for delivery." : "Notifications enabled.",
						)
					}
				>
					{current ? "Send test notification" : busy ? "Please wait…" : "Enable on this device"}
				</Button>
			)}
			{replacement && (
				<ConfirmSheet
					title="Replace notifications in this browser?"
					text="This stops notifications for the previous sign-in, even if it belongs to another account or setup fails. To keep both, cancel and use a separate browser profile."
					act="Replace subscription"
					onClose={() => ask(undefined)}
					onConfirm={() =>
						run(
							() => exclusive(() => replace(replacement)),
							"Notifications enabled.",
							" The previous subscription may have stopped. To restore it, return to the previous sign-in (even for the same account) or ask its owner to do so. In Notifications, remove This sign-in if listed, then enable again after 15 seconds.",
						)
					}
				/>
			)}
			{notice && <div aria-live="polite">{notice}</div>}
			{devices.map((d) => (
				<Button
					key={d.id}
					hierarchy="secondary"
					disabled={busy}
					onClick={() =>
						void run(async () => {
							if (!d.current || !supported) return call("remove", { id: d.id });
							await exclusive(async () => {
								await call("remove", { id: d.id });
								const r = await navigator.serviceWorker.getRegistration(scope);
								if (r?.scope !== new URL(scope, location.href).href) return;
								const local = await r.pushManager.getSubscription();
								if (local && (await fingerprint(local)) === d.fingerprint) await local.unsubscribe();
							});
						})
					}
				>
					Remove · {d.current ? "This sign-in" : d.label || "Other device"}
				</Button>
			))}
			<RowNote>
				These choices apply to all your devices. Only main conversations you can read are included.
			</RowNote>
			<RowList>
				<SwitchRow
					label="Completed replies"
					checked={prefs.complete}
					disabled={busy}
					onChange={(complete) => update({ complete })}
				/>
				<SwitchRow
					label="Failed runs"
					checked={prefs.failed}
					disabled={busy}
					onChange={(failed) => update({ failed })}
				/>
				<SwitchRow
					label="All projects"
					description="Include future projects, too."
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
	const [current, set] = useState<{ subject: string; locked: boolean; open: boolean }>();
	const [draft, edit] = useState(""),
		[error, say] = useState(""),
		[busy, pending] = useState(false);
	useEffect(() => {
		let mounted = true;
		void call("contact")
			.then((data) => {
				if (mounted) {
					set(data);
					edit(data.subject);
				}
			})
			.catch(() => {
				if (mounted) say("Could not read the Web Push settings.");
			});
		return () => {
			mounted = false;
		};
	}, []);
	const subject = draft.trim();
	const valid = validSubject(subject);
	const fixed = current?.locked || !current?.open;
	async function save() {
		pending(true);
		say("");
		try {
			await call("save-contact", { subject, expected: current?.subject });
			close();
		} catch {
			say("Could not save. Reopen Web Push to check the latest contact and policy.");
		} finally {
			pending(false);
		}
	}
	return (
		<Stack gap="small" align="stretch">
			<RowNote>
				This Pi sends the contact to browser push providers for every user. Use a public HTTPS page or mailto:
				address. Never enter secrets or an internal address.
			</RowNote>
			{current && (
				<>
					<RowList>
						{fixed ? (
							<RowNote>{current.subject || "Off"}</RowNote>
						) : (
							<InputRow label="VAPID contact" value={draft} placeholder="https://… or mailto:…" onChange={edit} />
						)}
					</RowList>
					<RowNote>
						{fixed
							? "Managed by configuration policy."
							: !valid
								? "Enter a valid public contact without a query or fragment."
								: "Clear the contact and save to stop sending for everyone. Devices stay registered."}
					</RowNote>
					{!fixed && (
						<Button
							disabled={!valid || current.subject === subject || busy}
							pending={busy}
							onClick={() => void save()}
						>
							{subject || !current.subject ? "Save contact" : "Turn off Web Push"}
						</Button>
					)}
				</>
			)}
			{error && <div role="alert">{error}</div>}
		</Stack>
	);
}
function ServiceRow() {
	const me = useMe();
	const [open, show] = useState(false);
	if (me?.kind !== "person" || !me.owner) return null;
	const close = () => show(false);
	return (
		<>
			<ValueRow Icon={SettingsIcon} label="Web Push" onChoose={() => show(true)} />
			{open && (
				<RowSheet title="Web Push" Icon={SettingsIcon} line={null} onClose={close}>
					{() => <ContactForm close={close} />}
				</RowSheet>
			)}
		</>
	);
}
export default defineFacet((_, self) => {
	self.contribute(PiSettings, [{ slot: "this-pi", part: p.id("push-contact"), order: 12, component: ServiceRow }]);
	self.contribute(Translations, messages.translations);
	pageHold(self, Foreground);
	preferenceSection(self, {
		name: "notifications",
		title: messages.message("title"),
		icon: SettingsIcon,
		component: Notifications,
	});
});
