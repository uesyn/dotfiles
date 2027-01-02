import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { plugin, TaskAltIcon, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { ModeProps } from "../../review-sdk/contract.web.ts";
import { ModeWindow, useModeLocation, type ModeControls } from "../../review-sdk/mode.tsx";
import type { Comparison } from "../../review-sdk/latest.ts";
import { Workspace } from "./surface.tsx";
import { messages } from "./messages.ts";

type Resume = { comparison?: Comparison; active?: boolean };
const resumeSlot = plugin("uesyn.changes").pageSlot<Resume>("review-resume", { initial: {} });

export function Mode(props: ModeProps) {
	const { t } = useMessages(messages);
	const place = useModeLocation(props, useSessionSide()?.area);
	const [resume, remember] = usePageSlot(resumeSlot, place.scope);
	return (
		<ModeWindow {...place} name="review" icon={<TaskAltIcon />} compact={props.compact}
			renderLauncher={props.renderLauncher}
			title={t("review")} resume={resume.active ? t("resume") : undefined}
			maximize={t("maximize")} restore={t("restore")} closeMode={t("closeMode")}
			finishEdit={t("finishEdit")} loading={t("loading")}>
			{(controls, location) => <Workspace key={place.scope} {...props} {...location} {...controls}
				resume={resume} remember={remember} />}
		</ModeWindow>
	);
}
export type Controls = ModeControls & {
	resume: Resume;
	remember: (next: Resume) => void;
};
