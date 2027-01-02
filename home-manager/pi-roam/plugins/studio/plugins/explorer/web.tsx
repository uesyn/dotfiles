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
import { TreePane } from "../../review-sdk/tree-pane.tsx";

const explorer = plugin("uesyn.explorer");
const files = explorer.pageSlot<FileTabs>("files", { initial: { paths: [], reading: false } });
const width = explorer.pageSlot<number>("tree-width", { initial: 26 });

function Explorer(props: ModeProps) {
	const { t } = useMessages(messages);
	const place = useModeLocation(props);
	const { scope } = place;
	const [tabs, setTabs] = usePageSlot(files, scope);
	const [share, saveShare] = usePageSlot(width, scope);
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
					<TreePane label={t("resize")} saved={share} save={saveShare}>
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

export default defineFacet((_host, self) => {
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, [...messages.translations, ...sdkMessages.translations]);
	self.contribute(Components, [componentOf(ExplorerMode, Explorer)]);
});
