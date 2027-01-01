import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	CommandScope,
	ErrorLine,
	NotAvailable,
	OpenInFullIcon,
	TaskAltIcon,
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
					<TaskAltIcon />
				</IconButton>
			) : (
				<Button hierarchy="tertiary" density="compact" data-review-mode="" iconStart={<TaskAltIcon />} onClick={launch}>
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
