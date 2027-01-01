import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	CommandScope,
	ErrorLine,
	NotAvailable,
	OpenInFullIcon,
	plugin,
	useMessages,
	usePageSlot,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useState } from "react";
import type { ModeProps } from "../../review-sdk/contract.web.ts";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Comparison } from "../../review-sdk/latest.ts";
import { Workspace } from "./surface.tsx";
import { messages } from "./messages.ts";
import styles from "./mode.module.css";

// Google Material Symbols Outlined, fact_check (Apache-2.0). Elanor’s
// unchanged path is not exported by the web kit. See ../studio/NOTICE.
export function FactCheckIcon() {
	return (
		<svg aria-hidden="true" width="20" height="20" viewBox="0 -960 960 960" fill="currentColor">
			<path d="M168-144q-29.7 0-50.85-21.15Q96-186.3 96-216v-528q0-29.7 21.15-50.85Q138.3-816 168-816h624q29.7 0 50.85 21.15Q864-773.7 864-744v528q0 29.7-21.15 50.85Q821.7-144 792-144H168Zm0-72h624v-528H168v528Zm43-71h192v-72H211v72Zm371-73 170-170-51-51-119 119-51-51-51 51 102 102Zm-371-84h192v-72H211v72Zm0-156h192v-72H211v72Zm-43 384v-528 528Z" />
		</svg>
	);
}

type Resume = { comparison?: Comparison; active?: boolean };
const resumeSlot = plugin("uesyn.changes").pageSlot<Resume>("review-resume", { initial: {} });

export function Mode(props: ModeProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const [bar, setBar] = useState<HTMLDivElement | null>(null);
	const [max, setMax] = useState(false);
	const [editing, setEditing] = useState(0);
	const narrow = useNarrowViewport();
	const open = sheet.isOpen("review");
	const visible = open || editing > 0;
	const where = useConversationLocation(props.session, props.conversation);
	const location = where.kind === "ready" && where.key === props.conversation ? where.chosen : undefined;
	const scope = JSON.stringify([
		useSessionSide()?.area, props.session, props.conversation, location?.machine, location?.folder,
	]);
	const [resume, remember] = usePageSlot(resumeSlot, scope);
	const label = t(!visible && resume.active ? "resume" : "review");
	// Back ends the entire sheet stack without calling Modal.onOpenChange.
	// Keep the editor mounted while restoring its host-managed history entry.
	const pin = useCallback(() => {
		setEditing((n) => n + 1);
		return () => setEditing((n) => n - 1);
	}, []);
	useEffect(() => {
		if (!open && editing > 0) sheet.open("review");
	}, [open, editing, sheet]);
	function launch() {
		sheet.open("review");
	}
	const close = () => {
		if (!editing) sheet.close();
	};
	return (
		<>
			{props.compact ? (
				<IconButton
					className={styles.launch}
					data-review-mode=""
					aria-label={label}
					aria-pressed={visible}
					title={label}
					onClick={launch}
				>
					<FactCheckIcon />
				</IconButton>
			) : (
				<Button
					hierarchy="tertiary"
					density="compact"
					className={styles.launch}
					data-review-mode=""
					aria-pressed={visible}
					iconStart={<FactCheckIcon />}
					onClick={launch}
				>
					{label}
				</Button>
			)}
			{visible && (
				<Modal.Root
					open
					onOpenChange={(v) => {
						if (!v) close();
					}}
				>
					<Modal.Portal>
						<Modal.Backdrop variant="blur" />
						<Modal.Viewport className={styles.viewport} data-full={max || narrow}>
							<Modal.Popup data-review-mode-panel="" className={styles.panel} aria-label={t("review")}>
								<CommandScope modal>
									<div className={styles.top}>
										<strong>{t("review")}</strong>
										<div ref={setBar} className={styles.bar} />
										{!narrow && (
											<IconButton
												data-review-max=""
												aria-label={t(max ? "restore" : "maximize")}
												title={t(max ? "restore" : "maximize")}
												aria-pressed={max}
												onClick={() => setMax(!max)}
											>
												<OpenInFullIcon />
											</IconButton>
										)}
										<IconButton
											data-review-close=""
											disabled={!!editing}
											aria-label={t("closeMode")}
											title={t("closeMode")}
											onClick={close}
										>
											<CloseIcon />
										</IconButton>
									</div>
									{editing > 0 && <small role="status">{t("finishEdit")}</small>}
									{where.kind === "loading" ? <span role="status">{t("loading")}</span>
										: where.kind === "failed" ? <ErrorLine text={where.error} />
										: !location ? <NotAvailable />
										: <Workspace key={scope} scope={scope} {...props} {...location} bar={bar} editing={editing}
											pin={pin} resume={resume} remember={remember} />}
								</CommandScope>
							</Modal.Popup>
						</Modal.Viewport>
					</Modal.Portal>
				</Modal.Root>
			)}
		</>
	);
}
export type Controls = {
	scope: string;
	bar: HTMLDivElement | null;
	editing: number;
	pin: () => () => void;
	resume: Resume;
	remember: (next: Resume) => void;
};
