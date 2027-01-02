import { IconButton, Tabs } from "@earendil-works/elanor-react";
import { defineFacet, lastName, Translations } from "@earendil-works/pi-roam/v1";
import {
	componentOf, Components, createPortal, FolderIcon, LayersIcon, NotAvailable, plugin, PluginTexts,
	useComponent, useMessages, usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useEffect, useState, type ReactNode } from "react";
import { ExplorerMode, FileViewer, type ModeProps } from "../../review-sdk/contract.web.ts";
import { activateFile, closeFile, TabItems, type FileTabs } from "../../review-sdk/file-tabs.tsx";
import { messages as sdkMessages } from "../../review-sdk/messages.ts";
import { ModeWindow, useModeLocation } from "../../review-sdk/mode.tsx";
import layout from "../../review-sdk/mode.module.css";
import { SourceBrowser } from "./source-tree.tsx";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./explorer.module.css";

const explorer = plugin("uesyn.explorer");
const files = explorer.pageSlot<FileTabs>("files", { initial: { paths: [], reading: false } });
const width = explorer.pageSlot<number>("tree-width", { initial: 26 });

function Explorer(props: ModeProps) {
	const { t } = useMessages(messages);
	const place = useModeLocation(props);
	const { scope } = place;
	const [tabs, setTabs] = usePageSlot(files, scope);
	const Viewer = useComponent(FileViewer);
	const { active, paths, reading } = tabs;
	const pick = (path: string) => setTabs((old) => activateFile(old, path));
	return (
		<ModeWindow {...place} name="explorer" icon={<FolderIcon />} compact={props.compact}
			renderLauncher={props.renderLauncher}
			title={t("title")} maximize={t("maximize")} restore={t("restore")} closeMode={t("closeMode")}
			finishEdit={t("finishEdit")} loading={t("loading")}>
			{({ bar, editing, pin }, location) => !Viewer ? <NotAvailable /> : (
				<div key={scope} className={layout.split} data-explorer="" data-reading={reading && !!active}>
					{bar && active && createPortal(
						<div className={layout.switch}>
							<IconButton data-explorer-back="" aria-label={t(reading ? "back" : "opened")} title={t(reading ? "back" : "opened")}
								onClick={() => setTabs((old) => ({ ...old, reading: !old.reading }))}>
								{reading ? <FolderIcon /> : <LayersIcon />}
							</IconButton>
						</div>, bar)}
					<TreePane scope={scope}>
						<SourceBrowser scope={scope} session={props.session} machine={location.machine}
							folder={location.folder} current={active} onPick={pick} />
					</TreePane>
					<Tabs.Root className={layout.deck} value={active ?? null}
						onValueChange={(path) => { if (typeof path === "string") pick(path); }}>
						{paths.length > 0 && (
							<div className={layout.tabs}>
								<Tabs.List aria-label={t("opened")}>
									<TabItems mode="explorer" tabs={tabs} editing={editing} label={lastName}
										closeLabel={(path) => t("closeTab", path)}
										close={(path) => setTabs((old) => closeFile(old, path))} />
									<Tabs.Indicator />
								</Tabs.List>
							</div>
						)}
						{!active && <span className={layout.empty}>{t("selectFile")}</span>}
						{paths.map((path) => (
							<FilePanel key={path} path={path} active={path === active}>
								<Viewer folder={location.folder} session={props.session} machine={location.machine} path={path}
									resumeKey={JSON.stringify([scope, path])} pin={pin} onOpen={pick} />
							</FilePanel>
						))}
					</Tabs.Root>
				</div>
			)}
		</ModeWindow>
	);
}

// Restore tab titles immediately, but fetch only files the reader visits this time.
// Once loaded, keep a tab mounted so switching files never loses a comment draft.
function FilePanel({ path, active, children }: { path: string; active: boolean; children: ReactNode }) {
	const [visited, visit] = useState(active);
	useEffect(() => {
		if (active) visit(true);
	}, [active]);
	return (
		<Tabs.Panel value={path} keepMounted className={layout.document}>
			{(active || visited) && <PaneShown value={active}>{children}</PaneShown>}
		</Tabs.Panel>
	);
}

const clamp = (n: number) => Math.max(18, Math.min(60, Math.round(n)));
function TreePane({ scope, children }: { scope: string; children: ReactNode }) {
	const { t } = useMessages(messages);
	const [saved, save] = usePageSlot(width, scope);
	const [draft, resize] = useState<number>();
	const share = draft ?? saved;
	return (
		<>
			<div className={layout.sidebar} style={{ "--tree-width": `${share}%` } as React.CSSProperties}>{children}</div>
			<div className={styles.grip} role="separator" tabIndex={0} aria-orientation="vertical"
				aria-label={t("resize")} aria-valuemin={18} aria-valuemax={60} aria-valuenow={share}
				onDoubleClick={() => save(26)}
				onKeyDown={(event) => {
					if (event.key === "ArrowLeft") save(clamp(share - 2));
					else if (event.key === "ArrowRight") save(clamp(share + 2));
					else if (event.key === "Home") save(26);
					else return;
					event.preventDefault();
				}}
				onPointerDown={(event) => {
					if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={(event) => {
					if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
					const box = event.currentTarget.parentElement?.getBoundingClientRect();
					if (box?.width) resize(clamp(100 * (event.clientX - box.left) / box.width));
				}}
				onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) save(share); }}
				onLostPointerCapture={() => resize(undefined)} />
		</>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, [...messages.translations, ...sdkMessages.translations]);
	self.contribute(Components, [componentOf(ExplorerMode, Explorer)]);
});
