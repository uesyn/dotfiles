// These are names, not shared module state. Each plugin bundles its own copy.
import { plugin as names, type TypedPath, type SessionId, type TableItem } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ChangedFile, VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import { plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType, ReactNode } from "react";
import type { Binding } from "./annotations.ts";
import type { Direction } from "./diff-context.ts";
import type { Gap, ParsedPatch } from "./patch.ts";
import type { Box } from "./media.ts";

export type FileResource = { kind: "file"; machine: MachineId; path: string };
export type Comparison = {
	kind: "diff";
	reviewFolder?: TypedPath;
	machine: MachineId;
	root: TypedPath;
	range: VcsRange;
	path: string;
};
export type Resource = FileResource | Comparison;
export type Scope = { session: SessionId; machine: MachineId };
export type FileIndexProps = Scope & {
	folder: string;
	children: (counts: ReadonlyMap<string, number> | undefined, error?: string) => ReactNode;
};
export const FileIndex = plugin("uesyn.explorer").component<FileIndexProps>("file-index");
const viewers = plugin("uesyn.viewers");
export const Viewer = viewers.sidePart<Resource | undefined>("resource");
export type RenderProps = {
	session: SessionId;
	resource: FileResource | (Comparison & { file: ChangedFile });
	pin: () => () => void;
	media?: RenderMedia;
	browser?: Pick<FileViewerProps, "folder" | "onOpen">;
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
export const ViewerExtensions = names("uesyn.viewers").registry<
	readonly ViewerExtension[],
	ReadonlyMap<string, TableItem<ViewerExtension>>
>("extensions", { version: 1 });

// The host decides grouping and placement. The inbox also works without Viewers.
export function useOpenFile() {
	const side = useSessionSide();
	const available = useRegistry(SessionParts)?.some((p) => p.slot === "side" && p.part === Viewer.part);
	return (machine: MachineId, path: string) => {
		if (available) side?.open(Viewer, { kind: "file", machine, path }, { pending: true });
		else side?.open(FilePane, { machine, path }, { pending: true });
	};
}

// Git badges are optional and never initialize a personal review.
export type GitBadgeProps = Scope & {
	folder: string;
	conversation: ConversationKey;
	children: (badges?: ReadonlyMap<string, string>) => ReactNode;
};
export const GitBadges = plugin("uesyn.changes").component<GitBadgeProps>("git-badges");
export type ModeProps = {
	session: SessionId;
	conversation: ConversationKey;
	compact?: boolean;
	/** Move only the button between toolbars, never the open sheet or its drafts. */
	renderLauncher?: (button: ReactNode) => ReactNode;
};
export const ReviewMode = plugin("uesyn.changes").component<ModeProps>("review-mode");
export const ExplorerMode = plugin("uesyn.explorer").component<ModeProps>("explorer-mode");
export type FileViewerProps = Scope & {
	folder: string;
	path: string;
	resumeKey: string;
	pin: () => () => void;
	onOpen: (path: string) => void;
};
export const FileViewer = viewers.component<FileViewerProps>("file-viewer");

// Review supplies a frozen, server-verified patch. The Viewer owns
// selection, layout and editor leases just as in a regular Git preview.
export type SnapshotProps = {
	readOnly?: boolean;
	patch: ParsedPatch;
	resumeKey: string;
	session: SessionId;
	resource: Comparison & { file: ChangedFile };
	context?: {
		whole: boolean;
		busy: boolean;
		disabled: boolean;
		expansionLimit: boolean;
		toggle: () => void;
		reveal: (gap: Gap, direction: Direction) => void;
	} | undefined;
	pin: () => () => void;
};
export const SnapshotViewer = viewers.component<SnapshotProps>("snapshot-viewer");

export type ReviewThreadsProps = Scope & {
	pin: () => () => void;
	openFile: (path: string) => void;
	root: string;
	base: string;
	partial: boolean;
	versions: ReadonlyMap<string, string | undefined>;
};
export const ReviewThreads = plugin("uesyn.changes").component<ReviewThreadsProps>("review-threads");
