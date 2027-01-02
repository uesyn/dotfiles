import { Button, IconButton } from "@earendil-works/elanor-react";
import { sessionOf, mayMake, type ChildRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AddIcon,
  AddThing,
  ChevronRightIcon,
  ExpandMoreIcon,
  FolderIcon,
  FolderOpenIcon,
  AppsIcon,
  SettingsIcon,
  ErrorLine,
  NotAvailable,
  plugin,
  useAction,
  useCommand,
  useComponent,
  useLinks,
  useMessages,
  useMessageText,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { ArchiveSection, SessionDeletes, SessionRow } from "./session-menu.tsx";
import { BranchLabel } from "./workspace.tsx";
import styles from "./layout.module.css";
import { useContext, useEffect, useState } from "react";
import { CreationTarget, destination, Things, ThingFilter, NewThing } from "./things.tsx";
import { messages } from "./messages.ts";

const children = ["children"] as const;
const makes = ["makes"] as const;

// Global has no Coding rail row. Open the same sheet directly there.
const createSheet = plugin("uesyn.worktree-session").component<{
  place: WorkspaceId;
  open: (id: WorkspaceId) => void;
  onClose: () => void;
}>("create-session-sheet");

const projectForm = { kind: Project.name } as const;

function NewProject({ root }: { root: WorkspaceId }) {
  const { t } = useMessages(messages);
  const links = useLinks();
  const access = useWorkspace(root, makes);
  const [show, setShow] = useState(false);
  const allowed = access.kind === "ready" && access.held.can.make && mayMake(access.held.data.makes, Project);
  const start = () => setShow(true);
  useCommand(
    { id: "pi.coding.new-project", title: messages.message("newProject") },
    allowed ? start : undefined,
  );
  return (
    <>
      {allowed && (
        <Button className={styles.newProject} data-studio-new-project="" hierarchy="tertiary" onClick={start}>
          <AddIcon />
          {t("newProject")}
        </Button>
      )}
      {show && (
        <AddThing
          workspace={root}
          start={projectForm}
          onClose={() => setShow(false)}
          onAdded={(added) => {
            setShow(false);
            if (added.kind === "workspace") links.open(added, destination);
          }}
        />
      )}
    </>
  );
}

function Create({ place, row }: { place: WorkspaceId; row?: RailRow }) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const links = useLinks();
  const target = useContext(CreationTarget);
  const access = useWorkspace(place, makes);
  const Sheet = useComponent(createSheet);
  const [show, setShow] = useState(false);
  const actions = useRegistry(CodingRailActions);
  const creation =
    row &&
    actions?.find(
      (action) => action.id === "uesyn.worktree-session.new-session" && (action.appliesTo?.(row) ?? true),
    );
  const action = useAction();
  if (access.kind !== "ready" || !mayMake(access.held.data.makes, SessionWorkspace) || !access.held.can.make)
    return null;
  const available = row ? creation : Sheet;
  const label = !available ? t("missing") : creation ? text(creation.title) : t("createGlobal");
  function start() {
    if (!row) {
      setShow(true);
      return;
    }
    if (!creation || action.pending) return;
    void action.run((ctx) =>
      creation.run(row, ctx, {
        open: (target, to) => links.open(target, to ?? destination),
      }),
    );
  }
  return (
    <>
      <IconButton
        ref={target?.place === place ? target.button : undefined}
        data-studio-add={place}
        aria-label={label}
        title={label}
        className={styles.add}
        disabled={action.pending || !available}
        onClick={start}
      >
        <AddIcon />
      </IconButton>
      <ErrorLine text={action.error} />
      {show && Sheet && (
        <Sheet
          place={place}
          onClose={() => setShow(false)}
          open={(workspace) => links.open({ kind: "workspace", workspace }, destination)}
        />
      )}
    </>
  );
}

type LevelProps = { path: WorkspaceId[]; active: readonly WorkspaceId[] };

function Folder({ child, path, active }: LevelProps & { child: ChildRow }) {
  const links = useLinks();
  const { t } = useMessages(messages);
  const reveal = useContext(CreationTarget)?.reveal;
  const here = active.includes(child.workspace);
  const [expanded, setExpanded] = useState(here);
  useEffect(() => {
    if (here) setExpanded(true);
  }, [here, reveal]);
  const row: RailRow = {
    kind: "workspace",
    workspace: child.workspace,
    workspaceKind: child.kind,
    name: child.name,
    path,
    presence: child.presence,
    access: child.presence.kind === "present" ? child.presence.access : undefined,
  };
  const project = child.presence.kind === "present" && child.kind === Project.name;
  return (
    <li className={styles.folder}>
      <div className={styles.project}>
        <Button
          hierarchy="tertiary"
          title={child.name}
          className={styles.name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
          {expanded ? <FolderOpenIcon /> : <FolderIcon />}
          <span>{child.name}</span>
        </Button>
        {project && <NewThing place={child.workspace} />}
        {project && <Create place={child.workspace} row={row} />}
        {project && (
          <IconButton
            className={styles.add}
            data-studio-project-settings={child.workspace}
            title={t("projectSettings", child.name)}
            aria-label={t("projectSettings", child.name)}
            onClick={() =>
              links.open({ kind: "workspace", workspace: child.workspace }, { kind: "settings" })
            }
          >
            <SettingsIcon />
          </IconButton>
        )}
      </div>
      {expanded && <Level path={path} active={active} />}
    </li>
  );
}

function Level({
  path,
  active,
  only,
  global,
}: LevelProps & {
  only?: WorkspaceId;
  global?: boolean;
}) {
  const { t } = useMessages(messages);
  const target = useContext(CreationTarget);
  const [expanded, setExpanded] = useState(true);
  const root = path.at(-1)!;
  const here = global && target?.place === root;
  useEffect(() => {
    if (here) setExpanded(true);
  }, [here, target?.reveal]);
  const current = useWorkspace(root, children);
  const links = useLinks();
  if (current.kind === "failed") return <ErrorLine text={current.error} />;
  if (current.kind === "unavailable") return <NotAvailable />;
  if (current.kind !== "ready") return null;
  const rows = current.held.data.children.rows;
  function renderChild(child: ChildRow) {
    const id = child.workspace;
    const presence = child.presence;
    if (only && only !== id) return null;
    if (child.kind === SessionWorkspace.name)
      return presence.kind !== "present" ? null : (
        <Things key={id} place={id}>
          {(toggle) => (
            <SessionRow
              parent={root}
              onSelect={() => target?.onSelect()}
              onRemoved={() => target?.onRemoved(id)}
              row={{
                kind: "workspace",
                workspace: id,
                workspaceKind: child.kind,
                name: child.name,
                path: [...path, id],
                presence,
                access: presence.access,
              }}
            >
              {toggle}
              <Button
                hierarchy="tertiary"
                className={styles.session}
                title={child.name}
                data-studio-session={id}
                aria-current={active.at(-1) === id || undefined}
                onClick={() => {
                  target?.onSelect();
                  links.open({ kind: "workspace", workspace: id }, destination);
                }}
              >
                <span
                  className={styles.dot}
                  data-status={presence.attention}
                  aria-label={
                    presence.attention === "none"
                      ? undefined
                      : t(presence.attention === "needs-you" ? "attention" : presence.attention)
                  }
                />
                <span className={styles.label}>
                  {child.name}
                  <BranchLabel session={sessionOf(id)} />
                </span>
                <TimeAgo at={presence.touchedAt} className={styles.time} />
              </Button>
            </SessionRow>
          )}
        </Things>
      );
    return child.leaf ? null : <Folder key={id} child={child} path={[...path, id]} active={active} />;
  }
  if (!global)
    return (
      <ul>
        {!only && <Things place={root} />}
        {rows.map(renderChild)}
      </ul>
    );
  return (
    <>
      <div className={styles.project}>
        <Button
          hierarchy="tertiary"
          className={styles.name}
          data-studio-global=""
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
          <AppsIcon />
          <span>{t("global")}</span>
        </Button>
        <NewThing place={root} />
        <Create place={root} />
      </div>
      {expanded && (
        <ul>
          <Things place={root} />
          {rows.filter((child) => child.kind === SessionWorkspace.name).map(renderChild)}
        </ul>
      )}
      <ul>{rows.filter((child) => child.kind !== SessionWorkspace.name).map(renderChild)}</ul>
    </>
  );
}

export function Sessions({
  root,
  parentPath,
  target,
  active,
}: {
  root: WorkspaceId;
  parentPath: WorkspaceId[];
  target: React.ContextType<typeof CreationTarget>;
  active: WorkspaceId[];
}) {
  const { t } = useMessages(messages);
  return (
    <SessionDeletes>
      <nav className={styles.sessions} aria-label={t("workspace")}>
        <div className={styles.heading}>
          <strong>{t("workspace")}</strong>
          <ThingFilter />
          <CommandMenuButton />
        </div>
        <NewProject root={root} />
        <CreationTarget.Provider value={target}>
          <div className={styles.tree}>
            {parentPath.length ? (
              <Level path={parentPath} only={root} active={active} />
            ) : (
              <Level path={[root]} active={active} global />
            )}
            <ArchiveSection root={root} />
          </div>
        </CreationTarget.Provider>
      </nav>
    </SessionDeletes>
  );
}
