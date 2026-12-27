import {
  sessionOf,
  mayMake,
  str,
  PI_WORKSPACE,
  type ArchivedRow,
  type ChildRow,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AddIcon,
  ArchiveIcon,
  ChevronRightIcon,
  ExpandMoreIcon,
  FolderIcon,
  FolderOpenIcon,
  AppsIcon,
  CallSplitIcon,
  ErrorLine,
  NotAvailable,
  plugin,
  useAction,
  useArchived,
  useRolePlaces,
  useLinks,
  useMessages,
  useMessageText,
  usePageSlot,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { SessionRow } from "./session-menu.tsx";
import { BranchLabel } from "./workspace.tsx";
import styles from "./layout.module.css";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { messages, Studio } from "./plugin.ts";

const method = plugin("local.studio").pageSlot<string>("method", {
  initial: "",
  stored: { version: 1, schema: str() },
});
const CreationTarget = createContext<{
  place: WorkspaceId;
  button: RefObject<HTMLButtonElement | null>;
  onSelect: () => void;
  onRemoved: (id: WorkspaceId) => void;
  reveal: number;
} | null>(null);
const children = ["children"] as const;
const makes = ["makes"] as const;
export const destination = { kind: "app", app: Studio } as const;

// Only explicitly supported creation flows may be assigned to +. Never run
// arbitrary rail actions (which can include deletion) as a stored default.
const creators = new Set(["local.worktrees.new-session", "local.worktrees.open"]);

function Create({ place, row }: { place: WorkspaceId; row?: RailRow | undefined }) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const links = useLinks();
  const target = useContext(CreationTarget);
  const access = useWorkspace(place, makes);
  const actions = useRegistry(CodingRailActions);
  const action = useAction();
  const [selected, choose] = usePageSlot(method, place);
  const make =
    access.kind === "ready" && mayMake(access.held.data.makes, SessionWorkspace)
      ? access.held.can.make
      : undefined;
  if (!make) return null;
  const choices =
    row && actions ? actions.filter((a) => creators.has(a.id) && (a.appliesTo?.(row) ?? true)) : [];
  const provider = choices.find((a) => a.id === selected);
  const missing = !!selected && !provider;
  const label = missing ? t("missing") : provider ? text(provider.title) : t("create");
  function start() {
    if (!make || action.pending || missing) return;
    void action.run(async (ctx) => {
      if (selected) {
        if (row && provider)
          await provider.run(row, ctx, {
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
      {(choices.length > 0 || missing) && (
        <label className={styles.picker} title={label} data-custom={!!selected || undefined}>
          {selected ? <CallSplitIcon /> : <ExpandMoreIcon />}
          <select
            aria-label={t("method")}
            data-studio-method={place}
            disabled={action.pending}
            value={selected}
            onChange={(event) => choose(event.currentTarget.value)}
          >
            <option value="">{t("create")}</option>
            {missing && (
              <option value={selected} disabled>
                {t("missing")}
              </option>
            )}
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {text(a.title)}
              </option>
            ))}
          </select>
        </label>
      )}
      <ErrorLine text={action.error} />
    </>
  );
}

type LevelProps = { path: WorkspaceId[]; active: readonly WorkspaceId[] };

function Folder({ child, path, active }: LevelProps & { child: ChildRow }) {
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
  return (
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
      </div>
      {expanded && <Level path={path} active={active} />}
    </li>
  );
}

function Level({ path, active, only }: LevelProps & { only?: WorkspaceId }) {
  const { t } = useMessages(messages);
  const target = useContext(CreationTarget);
  const current = useWorkspace(path.at(-1), children);
  const links = useLinks();
  if (current.kind === "failed") return <ErrorLine text={current.error} />;
  if (current.kind === "unavailable") return <NotAvailable />;
  if (current.kind !== "ready") return null;
  return (
    <ul>
      {current.held.data.children.rows.map((child) => {
        const id = child.workspace;
        if (only && only !== id) return null;
        if (child.kind === SessionWorkspace.name)
          return child.presence.kind !== "present" ? null : (
            <SessionRow
              key={id}
              parent={path.at(-1)!}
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
      })}
    </ul>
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
        {matches.map((row) => (
          <li key={row.workspace} className={styles.archiveRow} data-studio-archived={row.workspace}>
            <span className={styles.label} title={row.name}>
              {row.name}
            </span>
            <TimeAgo at={row.archivedAt} className={styles.time} />
            {move && (
              <button
                type="button"
                aria-label={t("restoreName", row.name)}
                disabled={action.pending}
                onClick={() =>
                  void action.run(async (ctx) => {
                    await move.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx);
                    if (!ctx.abortSignal?.aborted) restored(row.name);
                  })
                }
              >
                {t("restore")}
              </button>
            )}
          </li>
        ))}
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
  const [archive, setArchive] = useState(false);
  useEffect(() => setArchive(false), [root, target?.reveal]);
  return (
    <nav className={styles.sessions} aria-label={t("sessions")}>
      <div className={styles.heading}>
        <strong>{t("sessions")}</strong>
        <CommandMenuButton />
      </div>
      <SessionFilters root={root} archive={archive} setArchive={setArchive} />
      <CreationTarget.Provider value={target}>
        <div className={styles.tree} hidden={archive}>
          {parentPath.length ? (
            <Level path={parentPath} only={root} active={active} />
          ) : (
            <>
              <div className={styles.project}>
                <span className={styles.name}>
                  <AppsIcon />
                  {t("global")}
                </span>
                {present && <Create place={root} />}
              </div>
              <Level path={[root]} active={active} />
            </>
          )}
        </div>
      </CreationTarget.Provider>
    </nav>
  );
}
