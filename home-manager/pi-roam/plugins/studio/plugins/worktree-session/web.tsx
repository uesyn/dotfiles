import { defineFacet, Translations, type EpochMs, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	Components,
	componentOf,
	plugin,
	CallSplitIcon,
	command,
	DeleteIcon,
	pageHold,
	RowSheet,
	useMessages,
	PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useState } from "react";
import { messages, pluginTexts } from "./messages.ts";
import { DeleteSession } from "./delete-session.tsx";
import { NewSession, startCommand } from "./new-session.tsx";

type DeleteProps = {
	archivedAt?: EpochMs;
	session: WorkspaceId;
	project: WorkspaceId;
	name: string;
	onRemoved?: (() => void) | undefined;
	onClose: () => void;
};
const deleteSheet = plugin("uesyn.worktree-session").component<DeleteProps>("delete-session-sheet");
function DeleteSheet({ name, onClose, ...props }: DeleteProps) {
	const { t } = useMessages(messages);
	return (
		<RowSheet Icon={DeleteIcon} title={t("deleteTitle")} line={name} onClose={onClose}>
			{({ close }) => <DeleteSession key={props.session} {...props} close={close} />}
		</RowSheet>
	);
}

type CreateTarget = { place: WorkspaceId; open: (id: WorkspaceId) => void };
type CreateProps = CreateTarget & { onClose: () => void };
const createSheet = plugin("uesyn.worktree-session").component<CreateProps>("create-session-sheet");
function CreateSheet({ place, open, onClose }: CreateProps) {
	const { t } = useMessages(messages);
	return (
		<RowSheet Icon={CallSplitIcon} title={t("startTitle")} line={null} onClose={onClose}>
			{({ close }) => (
				<NewSession
					place={place}
					onStarted={(id) => {
						close();
						open(id);
					}}
				/>
			)}
		</RowSheet>
	);
}

type Sheet =
	| CreateTarget
	| { session: WorkspaceId; project: WorkspaceId; name: string };

type SheetChannel = { show: ((start: Sheet) => void) | undefined };
function Sheets({ channel }: { channel: SheetChannel }) {
	const [start, set] = useState<Sheet>();
	useEffect(() => {
		channel.show = set;
		return () => {
			channel.show = undefined;
		};
	}, [channel]);
	if (!start) return null;
	if ("session" in start) return <DeleteSheet {...start} onClose={() => set(undefined)} />;
	return <CreateSheet {...start} onClose={() => set(undefined)} />;
}

export default defineFacet((_host, self) => {
	self.contribute(PluginTexts, pluginTexts);
	self.contribute(Translations, messages.translations);
	command(self, startCommand);
	self.contribute(Components, [componentOf(createSheet, CreateSheet), componentOf(deleteSheet, DeleteSheet)]);
	// A rail menu is unmounted after its action. Keep the sheet in the page.
	const channel: SheetChannel = { show: undefined };
	pageHold(self, () => <Sheets channel={channel} />);
	self.contribute(CodingRailActions, [
		{
			id: "uesyn.worktree-session.delete-session",
			order: 80,
			title: messages.message("deleteSession"),
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" &&
				row.workspaceKind === SessionWorkspace.name &&
				row.presence.kind === "present" &&
				row.path.length > 1,
			async run(row) {
				const project = row.path.at(-2);
				if (project) requestAnimationFrame(() => channel.show?.({ project, session: row.workspace, name: row.name }));
			},
		},
		{
			id: "uesyn.worktree-session.new-session",
			order: 21,
			title: messages.message("newSession"),
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
			async run(row, _ctx, links) {
				// Let the rail menu finish closing before opening another sheet on phones.
				requestAnimationFrame(() =>
					channel.show?.({
						place: row.workspace,
						open: (workspace) => links.open({ kind: "workspace", workspace }),
					}),
				);
			},
		},
	]);
});
