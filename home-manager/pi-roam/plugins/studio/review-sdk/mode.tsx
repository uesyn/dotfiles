import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	CommandScope,
	ErrorLine,
	NotAvailable,
	OpenInFullIcon,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";
import type { ModeProps } from "./contract.web.ts";
import styles from "./mode.module.css";

export function useModeLocation(props: ModeProps, area?: string) {
	const where = useConversationLocation(props.session, props.conversation);
	const location = where.kind === "ready" && where.key === props.conversation ? where.chosen : undefined;
	const scope = JSON.stringify([
		area, props.session, props.conversation, location?.machine, location?.folder,
	]);
	return { where, location, scope };
}

export type ModeControls = {
	scope: string;
	bar: HTMLDivElement | null;
	editing: number;
	pin: () => () => void;
};

type WindowProps = ReturnType<typeof useModeLocation> & Pick<ModeProps, "compact" | "renderLauncher"> & {
	name: "explorer" | "review";
	icon: ReactElement;
	title: string;
	resume?: string;
	maximize: string;
	restore: string;
	closeMode: string;
	finishEdit: string;
	loading: string;
	children: (controls: ModeControls, location: NonNullable<WindowProps["location"]>) => ReactNode;
};

export function ModeWindow(props: WindowProps) {
	const { name, icon, title, where, location, scope } = props;
	const sheet = useSheet();
	const [bar, setBar] = useState<HTMLDivElement | null>(null);
	const [max, setMax] = useState(false);
	const [editing, setEditing] = useState(0);
	const narrow = useNarrowViewport();
	const open = sheet.isOpen(name);
	const visible = open || editing > 0;
	const label = !visible && props.resume ? props.resume : title;
	// Back ends the entire sheet stack without calling Modal.onOpenChange.
	// Keep the editor mounted while restoring its host-managed history entry.
	const pin = useCallback(() => {
		setEditing((n) => n + 1);
		return () => setEditing((n) => n - 1);
	}, []);
	useEffect(() => {
		if (!open && editing > 0) sheet.open(name);
	}, [open, editing, sheet, name]);
	function launch() {
		sheet.open(name);
	}
	const close = () => {
		if (!editing) sheet.close();
	};
	const button = props.compact ? (
		<IconButton
			className={styles.launch}
			data-mode="" {...{ [`data-${name}-mode`]: "" }}
			aria-label={label}
			aria-pressed={visible}
			title={label}
			onClick={launch}
		>
			{icon}
		</IconButton>
	) : (
		<Button
			hierarchy="tertiary"
			density="compact"
			className={styles.launch}
			data-mode="" {...{ [`data-${name}-mode`]: "" }}
			aria-pressed={visible}
			iconStart={icon}
			onClick={launch}
		>
			{label}
		</Button>
	);
	return (
		<>
			{props.renderLauncher ? props.renderLauncher(button) : button}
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
							<Modal.Popup data-mode-panel="" {...{ [`data-${name}-mode-panel`]: "" }} className={styles.panel} aria-label={title}>
								<CommandScope modal>
									<div className={styles.top}>
										<strong>{title}</strong>
										<div ref={setBar} className={styles.bar} />
										{!narrow && (
											<IconButton
												{...{ [`data-${name}-max`]: "" }}
												aria-label={max ? props.restore : props.maximize}
												title={max ? props.restore : props.maximize}
												aria-pressed={max}
												onClick={() => setMax(!max)}
											>
												<OpenInFullIcon />
											</IconButton>
										)}
										<IconButton
											{...{ [`data-${name}-close`]: "" }}
											disabled={!!editing}
											aria-label={props.closeMode}
											title={props.closeMode}
											onClick={close}
										>
											<CloseIcon />
										</IconButton>
									</div>
									{editing > 0 && <small role="status">{props.finishEdit}</small>}
									{where.kind === "loading" ? <span role="status">{props.loading}</span>
										: where.kind === "failed" ? <ErrorLine text={where.error} />
										: !location ? <NotAvailable />
										: props.children({ scope, bar, editing, pin }, location)}
								</CommandScope>
							</Modal.Popup>
						</Modal.Viewport>
					</Modal.Portal>
				</Modal.Root>
			)}
		</>
	);
}
