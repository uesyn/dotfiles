import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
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
  useAction,
  useLinks,
  useMessages,
  useMessageText,
  usePopup,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useState, type ReactNode } from "react";
import { messages } from "./plugin.ts";
import styles from "./layout.module.css";

const noRead = [] as const;

type Dialog = "rename" | "share" | "move" | "archive" | "delete";
// An action always acts on its own row, not the active tab. Only hold
// permissions while the menu or its dialog is open, even for a long list.
export function SessionRow({
  row,
  parent,
  onRemoved,
  children,
}: {
  row: Extract<RailRow, { kind: "workspace" }>;
  parent: WorkspaceId;
  onRemoved: () => void;
  children: ReactNode;
}) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const links = useLinks();
  const popup = usePopup();
  const [dialog, setDialog] = useState<Dialog>();
  const { workspace: id, name } = row;
  const interested = popup.open || !!dialog;
  const own = useWorkspace(interested ? id : undefined, noRead);
  const above = useWorkspace(interested ? parent : undefined, noRead);
  const move = above.kind === "ready" ? above.held.can.move : undefined;
  const can = own.kind === "ready" ? own.held.can : undefined;
  const rename = can?.rename;
  const actions = useRegistry(CodingRailActions);
  const worktrees =
    move && actions?.find((a) => a.id === "local.worktrees.delete-session" && (a.appliesTo?.(row) ?? true));
  const action = useAction();
  const close = () => setDialog(undefined);
  const label = t("sessionActions", name);
  return (
    <li
      className={styles.sessionRow}
      onContextMenu={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        popup.onOpenChange(true);
      }}
      onKeyDown={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          popup.onOpenChange(true);
        }
      }}
    >
      {children}
      <Menu.Root popup={popup}>
        <Menu.Trigger
          render={
            <button
              className={styles.more}
              type="button"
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
              {own.kind === "loading" || above.kind === "loading" ? (
                <Menu.Item disabled>{t("loading")}</Menu.Item>
              ) : (
                <>
                  {rename && (
                    <Menu.Item
                      data-studio-action="rename"
                      icon={<EditIcon />}
                      onClick={() => setDialog("rename")}
                    >
                      {t("renameSession")}
                    </Menu.Item>
                  )}
                  {can?.share && move && (
                    <Menu.Item
                      data-studio-action="move"
                      icon={<MoveUpIcon />}
                      onClick={() => setDialog("move")}
                    >
                      {t("moveSession")}
                    </Menu.Item>
                  )}
                  {can?.share && (
                    <Menu.Item
                      data-studio-action="share"
                      icon={<PersonAddIcon />}
                      onClick={() => setDialog("share")}
                    >
                      {t("shareSession")}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    data-studio-action="settings"
                    icon={<SettingsIcon />}
                    onClick={() => links.open({ kind: "workspace", workspace: id }, { kind: "settings" })}
                  >
                    {t("settings")}
                  </Menu.Item>
                  {move && (
                    <>
                      <Menu.Separator />
                      <Menu.Item
                        data-studio-action="archive"
                        icon={<ArchiveIcon />}
                        onClick={() => setDialog("archive")}
                      >
                        {t("archiveSession")}
                      </Menu.Item>
                      {worktrees && (
                        <Menu.Item
                          data-studio-action="worktree"
                          className={styles.destructive}
                          icon={worktrees.icon && <worktrees.icon />}
                          disabled={action.pending}
                          onClick={() => void action.run((ctx) => worktrees.run(row, ctx, links))}
                        >
                          {text(worktrees.title)}
                        </Menu.Item>
                      )}
                      <Menu.Item
                        data-studio-action="delete"
                        className={styles.destructive}
                        icon={<DeleteIcon />}
                        onClick={() => setDialog("delete")}
                      >
                        {t("deleteSession")}
                      </Menu.Item>
                    </>
                  )}
                </>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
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
            if (!ctx.abortSignal?.aborted) onRemoved();
          }}
        />
      )}
      {dialog === "delete" && move && (
        <ConfirmSheet
          data={{ "data-studio-delete": id }}
          title={t("deleteTitle", name)}
          text={t("deleteText")}
          act={t("deleteAct")}
          onClose={close}
          onConfirm={async (ctx) => {
            await move.removeWorkspace({ workspace: id }, ctx);
            if (!ctx.abortSignal?.aborted) onRemoved();
          }}
        />
      )}
      <ErrorLine text={action.error} />
    </li>
  );
}
