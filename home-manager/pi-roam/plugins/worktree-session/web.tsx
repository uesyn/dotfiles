import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { CallSplitIcon, command, DeleteIcon, pageHold, RowSheet } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useState } from "react";
import { messages } from "./contract.ts";
import { DeleteSession } from "./delete-session.tsx";
import { NewSession, startCommand } from "./new-session.tsx";

type Sheet =
	| { project: WorkspaceId; open: (id: WorkspaceId) => void }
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
	if ("session" in start)
		return (
			<RowSheet Icon={DeleteIcon} title="Delete session" line={start.name} onClose={() => set(undefined)}>
				{({ close }) => (
					<DeleteSession key={start.session} project={start.project} session={start.session} close={close} />
				)}
			</RowSheet>
		);
	return (
		<RowSheet
			Icon={CallSplitIcon}
			title="New session with worktree"
			line={null}
			onClose={() => set(undefined)}
		>
			{({ close }) => {
				const open = (id: WorkspaceId) => {
					close();
					start.open(id);
				};
				return <NewSession place={start.project} onStarted={open} />;
			}}
		</RowSheet>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, startCommand);
	// A rail menu is unmounted after its action. Keep the sheet in the page.
	const channel: SheetChannel = { show: undefined };
	pageHold(self, () => <Sheets channel={channel} />);
	self.contribute(CodingRailActions, [
		{
			id: "local.worktree-session.delete-session",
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
				if (project)
					requestAnimationFrame(() => channel.show?.({ project, session: row.workspace, name: row.name }));
			},
		},
		{
			id: "local.worktree-session.new-session",
			order: 21,
			title: messages.message("newSession"),
			icon: CallSplitIcon,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
			async run(row, _ctx, links) {
				// Let the rail menu finish closing before opening another sheet on phones.
				requestAnimationFrame(() =>
					channel.show?.({
						project: row.workspace,
						open: (workspace) => links.open({ kind: "workspace", workspace }),
					}),
				);
			},
		},
	]);
});
