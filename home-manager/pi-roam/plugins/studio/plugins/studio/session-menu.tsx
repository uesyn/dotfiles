import { IconButton } from "@earendil-works/elanor-react";
import type { ArchivedRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ArchiveIcon,
  ChatBubbleIcon,
  ConfirmSheet,
  DeleteIcon,
  EditIcon,
  ErrorLine,
  ManageDialog,
  Menu,
  MoreHorizIcon,
  MoveDialog,
  MoveUpIcon,
  PersonAddIcon,
  RowSheet,
  SettingsIcon,
  plugin,
  useComponent,
  useAction,
  useLinks,
  useMessages,
  useMessageText,
  usePopup,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailRows, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ArchiveActions, messages, type SessionAction } from "./plugin.ts";
import styles from "./layout.module.css";

const worktreeDelete = "local.worktree-session.delete-session";
type DeleteTarget = {
  project: WorkspaceId;
  session: WorkspaceId;
  name: string;
  archived: boolean;
  onRemoved: (() => void) | undefined;
};
const deleteSheet = plugin("local.worktree-session").component<DeleteTarget & { onClose: () => void }>(
  "delete-session-sheet",
);
const DeleteContext = createContext<((target: DeleteTarget) => void) | undefined>(undefined);

// The row disappears before Git cleanup finishes. Keep the sheet and any
// partial failure message alive outside both the active and archived lists.
export function SessionDeletes({ children }: { children: ReactNode }) {
  const Sheet = useComponent(deleteSheet);
  const [target, set] = useState<DeleteTarget>();
  return (
    <DeleteContext.Provider value={Sheet ? set : undefined}>
      {children}
      {Sheet && target && <Sheet {...target} onClose={() => set(undefined)} />}
    </DeleteContext.Provider>
  );
}
const noRead = [] as const;

type Dialog = "rename" | "share" | "move" | "archive";
// An action always acts on its own row, not the active tab. Only hold
// permissions while the menu or its dialog is open, even for a long list.
export function SessionRow({
  row,
  parent,
  onRemoved,
  archive,
  children,
}: { parent: WorkspaceId; children: ReactNode } & (
  | { row: Extract<RailRow, { kind: "workspace" }>; onRemoved: () => void; archive?: never }
  | { row: ArchivedRow; onRemoved?: never; archive: { restore: (() => void) | undefined } }
)) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const links = useLinks();
  const popup = usePopup();
  const [dialog, setDialog] = useState<Dialog>();
  const { workspace: id, name } = row;
  const interested = popup.open || !!dialog;
  const own = useWorkspace(interested && !archive ? id : undefined, noRead);
  const above = useWorkspace(interested ? parent : undefined, noRead);
  const move = above.kind === "ready" ? above.held.can.move : undefined;
  const can = own.kind === "ready" ? own.held.can : undefined;
  const rename = can?.rename;
  const actions = useRegistry(CodingRailActions);
  const rows = useRegistry(CodingRailRows);
  const archiveActions = useRegistry(ArchiveActions);
  const confirmDelete = useContext(DeleteContext);
  const remove =
    !archive && popup.open && move
      ? actions?.find((action) => action.id === worktreeDelete && (action.appliesTo?.(row) ?? true))
      : undefined;
  const action = useAction();
  // Bind each action to its own row type before merging it with the built-ins.
  function bind<R>(target: R, entries: readonly SessionAction<R>[]) {
    return entries
      .filter((item) => item.appliesTo?.(target) ?? true)
      .map((item) => ({
        order: item.order,
        id: item.id,
        title: text(item.title),
        icon: item.icon && <item.icon />,
        run: () => void action.run((ctx) => item.run(target, ctx, links)),
        plugin: true,
      }));
  }
  // Read-only archive rows need to know whether to show a trigger before opening.
  const hasMenu =
    !archive || !!archive.restore || archiveActions?.some((item) => item.appliesTo?.(row) ?? true);
  const close = () => setDialog(undefined);
  const label = t("sessionActions", name);
  // Coding rail slots. Stable ties put built-ins before kind actions, then global actions.
  const items: {
    order: number;
    id: string;
    title: string;
    icon: ReactNode;
    run: () => void;
    plugin?: boolean;
  }[] = [];
  if (popup.open) {
    function add(order: number, id: string, title: string, icon: ReactNode, run: () => void) {
      items.push({ order, id, title, icon, run });
    }
    if (archive) {
      if (move && archive.restore) add(20, "restore", t("restore"), null, archive.restore);
    } else {
      if (rename) add(30, "rename", t("renameSession"), <EditIcon />, () => setDialog("rename"));
      if (can?.share && move) add(40, "move", t("moveSession"), <MoveUpIcon />, () => setDialog("move"));
      if (can?.share) add(60, "share", t("shareSession"), <PersonAddIcon />, () => setDialog("share"));
      add(90, "settings", t("settings"), <SettingsIcon />, () =>
        links.open({ kind: "workspace", workspace: id }, { kind: "settings" }),
      );
    }
    if (archive) items.push(...bind(row, archiveActions ?? []));
    else {
      const entries = [...(rows?.get(row.workspaceKind)?.actions ?? []), ...(actions ?? [])];
      items.push(
        ...bind(
          row,
          entries.filter((entry) => entry.id !== worktreeDelete),
        ),
      );
    }
    items.sort((a, b) => a.order - b.order);
  }
  return (
    <li
      className={archive ? styles.archiveRow : styles.sessionRow}
      data-studio-archived={archive ? id : undefined}
      onContextMenu={(event) => {
        if (!hasMenu || !event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        popup.onOpenChange(true);
      }}
      onKeyDown={(event) => {
        if (!hasMenu || !event.currentTarget.contains(event.target as Node)) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          popup.onOpenChange(true);
        }
      }}
    >
      {children}
      {hasMenu && (
        <Menu.Root popup={popup}>
          <Menu.Trigger
            render={
              <IconButton
                className={archive ? undefined : styles.more}
                aria-label={label}
                title={label}
                data-studio-more={id}
              />
            }
          >
            <MoreHorizIcon />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4}>
              <Menu.Popup className={styles.sessionMenu} data-studio-session-menu={id}>
                {(!archive && own.kind === "loading") || above.kind === "loading" ? (
                  <Menu.Item disabled>{t("loading")}</Menu.Item>
                ) : (
                  <>
                    {items.map((item) => (
                      <Menu.Item
                        key={item.plugin ? `plugin:${item.id}` : item.id}
                        data-studio-action={item.id}
                        icon={item.icon}
                        disabled={!!item.plugin && action.pending}
                        onClick={item.run}
                      >
                        {item.title}
                      </Menu.Item>
                    ))}
                    {move && (
                      <>
                        <Menu.Separator />
                        {!archive && (
                          <Menu.Item
                            data-studio-action="archive"
                            icon={<ArchiveIcon />}
                            onClick={() => setDialog("archive")}
                          >
                            {t("archiveSession")}
                          </Menu.Item>
                        )}
                        <Menu.Item
                          data-studio-action={worktreeDelete}
                          className={styles.destructive}
                          icon={remove?.icon ? <remove.icon /> : <DeleteIcon />}
                          disabled={action.pending || !confirmDelete || (!archive && !remove)}
                          onClick={() =>
                            confirmDelete?.({
                              project: parent,
                              session: id,
                              name,
                              archived: !!archive,
                              onRemoved,
                            })
                          }
                        >
                          {archive
                            ? t("deleteSession")
                            : remove
                              ? text(remove.title)
                              : t("unavailableDelete")}
                        </Menu.Item>
                      </>
                    )}
                  </>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
      {dialog === "rename" && rename && (
        <RowSheet
          Icon={ChatBubbleIcon}
          title={name}
          line={t("renameSession")}
          rename="only"
          onRename={(name, ctx) => rename.setName({ name }, ctx)}
          onClose={close}
        >
          {() => null}
        </RowSheet>
      )}
      {dialog === "share" && can?.share && <ManageDialog workspace={id} onClose={close} />}
      {dialog === "move" && can?.share && move && (
        <MoveDialog
          moving="workspace"
          workspace={id}
          parent={parent}
          kind={SessionWorkspace.name}
          onClose={close}
        />
      )}
      {dialog === "archive" && move && (
        <ConfirmSheet
          danger={false}
          title={t("archiveTitle", name)}
          text={t("archiveText")}
          act={t("archiveSession")}
          onClose={close}
          onConfirm={async (ctx) => {
            await move.archiveWorkspace({ workspace: id, archived: true }, ctx);
            if (!ctx.abortSignal?.aborted) onRemoved?.();
          }}
        />
      )}
      <ErrorLine text={action.error} />
    </li>
  );
}
