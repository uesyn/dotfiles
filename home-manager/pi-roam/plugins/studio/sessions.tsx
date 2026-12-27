import {
  sessionOf,
  mayMake,
  PI_WORKSPACE,
  type ArchivedRow,
  type ChildRow,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AddIcon,
  ArchiveIcon,
  ChevronRightIcon,
  ExpandMoreIcon,
  FolderIcon,
  FolderOpenIcon,
  AppsIcon,
  SettingsIcon,
  TerminalIcon,
  useRegistry,
  ErrorLine,
  NotAvailable,
  useAction,
  useArchived,
  useRolePlaces,
  useLinks,
  useMessages,
  useMessageText,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { ProjectMethods, useMethods } from "./session-providers.tsx";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { TimeAgo, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { SessionRow } from "./session-menu.tsx";
import { BranchLabel } from "./workspace.tsx";
import styles from "./layout.module.css";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { messages, Studio } from "./plugin.ts";

const CreationTarget = createContext<{
  place: WorkspaceId;
  button: RefObject<HTMLButtonElement | null>;
  onSelect: () => void;
  onTerminal: (id: WorkspaceId) => void;
  onRemoved: (id: WorkspaceId) => void;
  reveal: number;
} | null>(null);
const children = ["children"] as const;
const makes = ["makes"] as const;
export const destination = { kind: "app", app: Studio } as const;

function Create({ place, row }: { place: WorkspaceId; row?: RailRow | undefined }) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const links = useLinks();
  const target = useContext(CreationTarget);
  const access = useWorkspace(place, makes);
  const methods = useMethods();
  const action = useAction();
  // Global has no project rail row and always uses Studio's built-in flow.
  const selected = row ? methods.createId : "";
  const make =
    access.kind === "ready" && mayMake(access.held.data.makes, SessionWorkspace)
      ? access.held.can.make
      : undefined;
  if (!make) return null;
  const choices = row ? methods.create.filter(({ action }) => action.appliesTo?.(row) ?? true) : [];
  const choice = choices.find(({ action }) => action.id === selected);
  const creation = choice?.action;
  const missing = selected === undefined || (!!selected && !creation);
  const label = missing ? t("missing") : creation ? text(creation.title) : t("create");
  function start() {
    if (!make || action.pending || missing) return;
    void action.run(async (ctx) => {
      if (selected) {
        if (row && creation)
          await creation.run(row, ctx, {
            open: (target, to) => links.open(target, to ?? destination),
          });
        return;
      }
      const { workspace } = await make.makeWorkspace(
        {
          kind: SessionWorkspace.name,
          name: t("create"),
          input: { nameFromFirstMessage: true },
        },
        ctx,
      );
      if (!ctx.abortSignal?.aborted) links.open({ kind: "workspace", workspace }, destination);
    });
  }
  return (
    <>
      <button
        type="button"
        ref={target?.place === place ? target.button : undefined}
        data-studio-add={place}
        aria-label={label}
        title={label}
        className={styles.add}
        disabled={action.pending || missing}
        onClick={start}
      >
        <AddIcon />
      </button>
      <ErrorLine text={action.error} />
    </>
  );
}

function ProjectTerminal({ place, name }: { place: WorkspaceId; name: string }) {
  const { t } = useMessages(messages);
  const target = useContext(CreationTarget);
  const parts = useRegistry(SessionParts);
  const access = useWorkspace(place, makes);
  const nearest = useNearestDefaults(place);
  const machines = useMachines(place);
  const action = useAction();
  const location = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
  const make =
    access.kind === "ready" && mayMake(access.held.data.makes, SessionWorkspace)
      ? access.held.can.make
      : undefined;
  if (
    !target ||
    !make ||
    location?.kind !== "folder" ||
    !parts?.some((p) => p.part === "pi.terminals.pane") ||
    machines.kind !== "ready" ||
    !machines.rows.some(
      (m) =>
        m.machine === location.location.machine && m.access === "use" && m.agentsWork && m.status === "ready",
    )
  )
    return null;
  const label = t("projectTerminal", name);
  return (
    <>
      <button
        type="button"
        className={styles.add}
        data-studio-project-terminal={place}
        title={label}
        aria-label={label}
        disabled={action.pending}
        onClick={() =>
          void action.run(async (ctx) => {
            // Pin the project's own machine and folder, bypassing worktree providers.
            const { workspace } = await make.makeWorkspace(
              { kind: SessionWorkspace.name, name: t("terminal"), input: { location } },
              ctx,
            );
            if (!ctx.abortSignal?.aborted) target.onTerminal(workspace);
          })
        }
      >
        <TerminalIcon />
      </button>
      <ErrorLine text={action.error} />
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
  const folder = (
    <li className={styles.folder}>
      <div className={styles.project}>
        <button
          type="button"
          title={child.name}
          className={styles.name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
          {expanded ? <FolderOpenIcon /> : <FolderIcon />}
          <span>{child.name}</span>
        </button>
        {expanded && child.presence.kind === "present" && <Create place={child.workspace} row={row} />}
        {expanded && project && <ProjectTerminal place={child.workspace} name={child.name} />}
        {project && (
          <button
            type="button"
            className={styles.add}
            data-studio-project-settings={child.workspace}
            title={t("projectSettings", child.name)}
            aria-label={t("projectSettings", child.name)}
            onClick={() => links.open({ kind: "workspace", workspace: child.workspace }, { kind: "settings" })}
          >
            <SettingsIcon />
          </button>
        )}
      </div>
      {expanded && <Level path={path} active={active} />}
    </li>
  );
  return project ? <ProjectMethods place={child.workspace}>{folder}</ProjectMethods> : folder;
}

function Level({ path, active, only, globalPresent }: LevelProps & {
  only?: WorkspaceId;
  globalPresent?: boolean;
}) {
  const { t } = useMessages(messages);
  const target = useContext(CreationTarget);
  const [expanded, setExpanded] = useState(true);
  const root = path.at(-1)!;
  const here = globalPresent !== undefined && target?.place === root;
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
    if (only && only !== id) return null;
    if (child.kind === SessionWorkspace.name)
      return child.presence.kind !== "present" ? null : (
        <SessionRow
          key={id}
          parent={root}
          onRemoved={() => target?.onRemoved(id)}
          row={{
            kind: "workspace",
            workspace: id,
            workspaceKind: child.kind,
            name: child.name,
            path: [...path, id],
            presence: child.presence,
            access: child.presence.access,
          }}
        >
          <button
            type="button"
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
              data-status={child.presence.attention}
              aria-label={
                child.presence.attention === "none"
                  ? undefined
                  : t(child.presence.attention === "needs-you" ? "attention" : child.presence.attention)
              }
            />
            <span className={styles.label}>
              {child.name}
              <BranchLabel session={sessionOf(id)} />
            </span>
            <TimeAgo at={child.presence.touchedAt} className={styles.time} />
          </button>
        </SessionRow>
      );
    return child.leaf ? null : <Folder key={id} child={child} path={[...path, id]} active={active} />;
  }
  if (globalPresent === undefined) return <ul>{rows.map(renderChild)}</ul>;
  return (
    <>
      <div className={styles.project}>
        <button
          type="button"
          className={styles.name}
          data-studio-global=""
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
          <AppsIcon />
          <span>{t("global")}</span>
        </button>
        {expanded && globalPresent && <Create place={root} />}
      </div>
      {expanded && <ul>{rows.filter((child) => child.kind === SessionWorkspace.name).map(renderChild)}</ul>}
      <ul>{rows.filter((child) => child.kind !== SessionWorkspace.name).map(renderChild)}</ul>
    </>
  );
}

const info = ["info"] as const;

function ArchiveGroup({
  parent,
  rows,
  query,
  restored,
}: {
  parent: WorkspaceId;
  rows: ArchivedRow[];
  query: string;
  restored: (name: string) => void;
}) {
  const { t } = useMessages(messages);
  const place = useWorkspace(parent, info);
  const held = place.kind === "ready" ? place.held : undefined;
  const move = held?.can.move;
  const action = useAction(held);
  const name = parent === PI_WORKSPACE ? t("global") : held?.data.info.name;
  const matches = name?.toLowerCase().includes(query)
    ? rows
    : rows.filter((row) => row.name.toLowerCase().includes(query));
  if (!matches.length && place.kind === "ready") return null;
  return (
    <li className={styles.folder}>
      {name && (
        <div className={styles.project}>
          <span className={styles.name}>
            <FolderIcon />
            <span title={name}>{name}</span>
          </span>
        </div>
      )}
      {place.kind === "loading" && t("loading")}
      {place.kind === "failed" && <ErrorLine text={place.error} />}
      {place.kind === "unavailable" && <NotAvailable />}
      <ul>
        {matches.map((row) => {
          const restore =
            move &&
            (() =>
              void action.run(async (ctx) => {
                await move.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx);
                if (!ctx.abortSignal?.aborted) restored(row.name);
              }));
          return (
            <SessionRow key={row.workspace} parent={parent} archive={{ restore }} row={row}>
              <span className={styles.label} title={row.name}>
                {row.name}
              </span>
              <TimeAgo at={row.archivedAt} className={styles.time} />
              {restore && (
                <button
                  type="button"
                  aria-label={t("restoreName", row.name)}
                  disabled={action.pending}
                  onClick={restore}
                >
                  {t("restore")}
                </button>
              )}
            </SessionRow>
          );
        })}
      </ul>
      <ErrorLine text={action.error} />
    </li>
  );
}

function ArchivePanel({
  archived,
  rows,
}: {
  archived: ReturnType<typeof useArchived>;
  rows: readonly ArchivedRow[];
}) {
  const { t } = useMessages(messages);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const groups = useMemo(() => Map.groupBy(rows, (row) => row.parent), [rows]);
  const search = query.trim().toLowerCase();
  const { pending, error, run } = useAction();
  const next = archived.kind === "ready" && archived.moreAfter ? archived.more : undefined;
  // Only search walks the entire archive. Stop on error until the user retries.
  useEffect(() => {
    if (!search || !next || pending || error) return;
    const timer = setTimeout(() => void run(next), 150);
    return () => clearTimeout(timer);
  }, [search, next, pending, error, run, rows]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  function restored(name: string) {
    setNotice(t("restored", name));
    input.current?.focus();
  }
  return (
    <div className={styles.tree}>
      <input
        autoFocus
        ref={input}
        type="search"
        className={styles.archiveSearch}
        aria-label={t("archiveSearch")}
        placeholder={t("archiveSearch")}
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setNotice("");
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !query || e.nativeEvent.isComposing) return;
          e.preventDefault();
          setQuery("");
        }}
      />
      <div role="status" className={styles.archiveNotice}>
        {notice}
      </div>
      {archived.kind === "loading" && t("loading")}
      {archived.kind === "failed" && <ErrorLine text={archived.error} />}
      {archived.kind === "unavailable" && <NotAvailable />}
      {archived.kind === "ready" && (
        <>
          <ul className={styles.archiveList}>
            {Array.from(groups, ([parent, items]) => (
              <ArchiveGroup key={parent} parent={parent} rows={items} query={search} restored={restored} />
            ))}
          </ul>
          {next ? (
            pending || (search && !error) ? (
              <p role="status">{t("loading")}</p>
            ) : (
              <button type="button" onClick={() => void run(next)}>
                {t("archiveMore")}
              </button>
            )
          ) : (
            <p className={styles.archiveEmpty}>{t(rows.length ? "archiveNoMatch" : "archiveEmpty")}</p>
          )}
          <ErrorLine text={error} />
        </>
      )}
    </div>
  );
}

// Keep live count updates and search paging from re-rendering the normal project tree.
function SessionFilters({
  root,
  archive,
  setArchive,
}: {
  root: WorkspaceId;
  archive: boolean;
  setArchive: (value: boolean) => void;
}) {
  const { t } = useMessages(messages);
  const places = useRolePlaces(root, {});
  const archived = useArchived(root, { screen: "local.studio" });
  const live = places.kind === "ready" ? places.rows : undefined;
  const loaded = archived.kind === "ready" ? archived.rows : undefined;
  const count = useMemo(() => live?.filter((row) => row.kind === SessionWorkspace.name).length, [live]);
  const rows = useMemo(() => loaded?.filter((row) => row.kind === SessionWorkspace.name) ?? [], [loaded]);
  return (
    <>
      <div className={styles.switcher}>
        <button
          type="button"
          data-studio-regular=""
          aria-pressed={!archive}
          onClick={() => setArchive(false)}
        >
          {t("regular")} <small>{count}</small>
        </button>
        <button type="button" data-studio-archive="" aria-pressed={archive} onClick={() => setArchive(true)}>
          <ArchiveIcon /> {t("archived")}
          {archived.kind === "ready" && (
            <small>
              {rows.length}
              {archived.moreAfter ? "+" : ""}
            </small>
          )}
        </button>
      </div>
      {archive && <ArchivePanel archived={archived} rows={rows} />}
    </>
  );
}

export function Sessions({
  root,
  parentPath,
  target,
  active,
  present,
}: {
  root: WorkspaceId;
  parentPath: WorkspaceId[];
  target: React.ContextType<typeof CreationTarget>;
  active: WorkspaceId[];
  present: boolean;
}) {
  const { t } = useMessages(messages);
  const { global } = useMethods();
  const [archive, setArchive] = useState(false);
  useEffect(() => setArchive(false), [root, target?.reveal]);
  return (
    <nav className={styles.sessions} aria-label={t("sessions")}>
      <div className={styles.heading}>
        <strong>{t("sessions")}</strong>
        <CommandMenuButton />
      </div>
      {!global.ready && (
        <div role="status" data-studio-defaults-unavailable="">
          {t("defaultsUnavailable")}
        </div>
      )}
      <SessionFilters root={root} archive={archive} setArchive={setArchive} />
      <CreationTarget.Provider value={target}>
        <div className={styles.tree} hidden={archive}>
          {parentPath.length ? (
            <Level path={parentPath} only={root} active={active} />
          ) : (
            <Level path={[root]} active={active} globalPresent={present} />
          )}
        </div>
      </CreationTarget.Provider>
    </nav>
  );
}
