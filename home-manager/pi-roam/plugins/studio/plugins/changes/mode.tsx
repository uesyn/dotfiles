import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	CommandScope,
	ErrorLine,
	NotAvailable,
	OpenInFullIcon,
	useMessages,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useState } from "react";
import type { ModeProps } from "../../review-sdk/contract.web.ts";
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

export function Mode(props: ModeProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const [bar, setBar] = useState<HTMLDivElement | null>(null);
	const [max, setMax] = useState(false);
	const [editing, setEditing] = useState(0);
	const narrow = useNarrowViewport();
	const open = sheet.isOpen("review");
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
					aria-label={t("review")}
					title={t("review")}
					onClick={launch}
				>
					<FactCheckIcon />
				</IconButton>
			) : (
				<Button hierarchy="tertiary" density="compact" data-review-mode="" iconStart={<FactCheckIcon />} onClick={launch}>
					{t("review")}
				</Button>
			)}
			{(open || editing > 0) && (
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
									<Located {...props} bar={bar} editing={editing} pin={pin} />
								</CommandScope>
							</Modal.Popup>
						</Modal.Viewport>
					</Modal.Portal>
				</Modal.Root>
			)}
		</>
	);
}
export type Controls = { bar: HTMLDivElement | null; editing: number; pin: () => () => void };
function Located(props: ModeProps & Controls) {
	const { session, conversation } = props;
	const where = useConversationLocation(session, conversation);
	const { t } = useMessages(messages);
	if (where.kind === "loading") return <span role="status">{t("loading")}</span>;
	if (where.kind === "failed") return <ErrorLine text={where.error} />;
	if (where.kind !== "ready" || !where.chosen || where.key !== conversation) return <NotAvailable />;
	return <Workspace key={JSON.stringify([session, conversation, where.chosen])} {...props} {...where.chosen} />;
}
