// These are names, not shared module state. Each plugin bundles its own copy.
import { plugin as names, type FolderPath, type SessionId, type TableItem } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ChangedFile, VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import { plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType, ReactNode } from "react";
import type { Binding } from "./annotations.ts";
import type { Box } from "./media.ts";

export type FileResource = { kind: "file"; machine: MachineId; path: string };
export type Comparison = { kind: "diff"; machine: MachineId; root: FolderPath; range: VcsRange; path: string };
export type Resource = FileResource | Comparison;
export type Scope = { session: SessionId; machine: MachineId };
export type FileIndexProps = Scope & {
	folder: string;
	hidden: boolean;
	children: (counts: ReadonlyMap<string, number> | undefined, error?: string) => ReactNode;
};
export const FileIndex = plugin("local.explorer").component<FileIndexProps>("file-index");
const viewers = plugin("local.viewers");
export const Viewer = viewers.sidePart<Resource | undefined>("resource");
export type RenderProps = {
	session: SessionId;
	resource: FileResource | (Comparison & { file: ChangedFile });
	pin: () => () => void;
	media?: RenderMedia;
};
// Media extensions get normalized coordinates and bounded, on-demand extraction,
// never a live canvas, PDF.js handle or access to the underlying file service.
export type MediaSelection = {
	box: Box;
	clear: () => void;
	text?: () => Promise<string>;
	snapshot: (max: number) => string;
};
export type MediaPage = { page: number; hash: string; selection?: MediaSelection };
export type MediaOptions = {
	toolbar?: ReactNode;
	blocked?: boolean;
	selectable?: boolean;
	/** A pending gesture must not cross a tool or permission change. */
	selectionOwner?: object;
	focus?: { hash: string; page: number };
	annotate?: (page: MediaPage) => { overlay: ReactNode; below: ReactNode };
};
export type RenderMedia = (options?: MediaOptions) => ReactNode;
// Plugins that also work without Viewers contribute to the standard Components
// registry, not an undeclared extension registry on a Threads-only page.
export const ReviewAnnotations = viewers.component<Binding>("review-annotations-v1");

// Contribute a renderer, a toolbar action, or both. All matching actions are shown;
// the first matching renderer in plugin order takes precedence over the built-in one.
export type ViewerExtension = {
	id: string;
	accepts: (resource: Resource) => boolean;
	annotations?: ComponentType<Binding>;
	toolbar?: ComponentType<RenderProps>;
	renderer?: ComponentType<RenderProps>;
};
export const ViewerExtensions = names("local.viewers").registry<
	readonly ViewerExtension[],
	ReadonlyMap<string, TableItem<ViewerExtension>>
>("extensions", { version: 1 });

// The host decides grouping and placement. Explorer and the inbox also work without Viewers.
export function useOpenFile() {
	const side = useSessionSide();
	const available = useRegistry(SessionParts)?.some((p) => p.slot === "side" && p.part === Viewer.part);
	return (machine: MachineId, path: string) => {
		if (available) side?.open(Viewer, { kind: "file", machine, path }, { pending: true });
		else side?.open(FilePane, { machine, path }, { pending: true });
	};
}
