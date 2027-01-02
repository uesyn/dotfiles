import { Button, IconButton, Tabs } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import layout from "./mode.module.css";

export type FileTabs = { paths: string[]; active?: string; reading: boolean };

export function activateFile(old: FileTabs, path: string): FileTabs {
	return { paths: old.paths.includes(path) ? old.paths : [...old.paths, path], active: path, reading: true };
}

export function closeFile(old: FileTabs, path: string): FileTabs {
	const paths = old.paths.filter((p) => p !== path);
	return {
		paths,
		active: old.active === path ? paths.at(-1) : old.active,
		reading: old.reading && paths.length > 0,
	};
}

type Props = {
	mode: "review" | "explorer";
	tabs: FileTabs;
	editing: number;
	label: (path: string) => string;
	closeLabel: (path: string) => string;
	close: (path: string) => void;
	menuPick?: (path: string) => void;
};

export function TabItems({ mode, tabs, editing, label, closeLabel, close, menuPick }: Props) {
	const selectedTab = useRef<HTMLDivElement>(null);
	useEffect(() => {
		selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [tabs.active, tabs.reading]);
	return tabs.paths.map((path) => {
		const active = path === tabs.active;
		const text = <span className={layout.tabText}>{label(path)}</span>;
		return (
			<div key={path} ref={active ? selectedTab : undefined} className={layout.tab} data-active={active}>
				{menuPick ? (
					<Button density="compact" hierarchy="tertiary" title={path} data-review-tab={path}
						aria-pressed={active} onClick={() => menuPick(path)}>{text}</Button>
				) : (
					<Tabs.Tab value={path} title={path} aria-label={path} {...{ [`data-${mode}-tab`]: path }}>
						{text}
					</Tabs.Tab>
				)}
				<IconButton {...{ [`data-${mode}-dismiss`]: path }} aria-label={closeLabel(path)}
					disabled={editing > 0} onClick={() => close(path)}>
					<CloseIcon />
				</IconButton>
			</div>
		);
	});
}
