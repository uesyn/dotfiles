import { ThingPlace, type SessionId, type ThingId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AddIcon,
  ChoiceRow,
  RowList,
  CommandScope,
  CloseIcon,
  TitleRow,
  useCommand,
  AddThing,
  createPortal,
  ErrorLine,
  HostedView,
  locatedThing,
  Menu,
  NotAvailable,
  Settings,
  useHeld,
  useLocate,
  useManagedThings,
  useMessages,
  useMessageText,
  useWorkspace,
  type OnPiece,
  type Target,
} from "@earendil-works/pi-roam/v1/web";
import {
  useViewOrder,
  CommandScopeProvider,
  useDefaultCommandScope,
  useKeyedCommandScopes,
  type ElementCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import {
  PaneLayout,
  PaneShown,
  usePaneShown,
  type Pane,
  type TabShows,
  groupOf,
  type PaneId,
  type PaneGroupId,
} from "@earendil-works/pi-roam/v1/web/layout";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Side } from "./lower.tsx";
import { IconButton, Modal } from "@earendil-works/elanor-react";
import {
  foldHandles,
  toggle,
  dismissDialog,
  chat,
  hidden,
  find,
  arrange,
  close,
  show,
  route,
  type Layout,
  type View,
} from "./panels.ts";
import type { useShortcuts } from "./tools.tsx";
import { FoldHandle } from "./handles.tsx";
import { MobileNavigation } from "./mobile.tsx";
import { messages } from "./messages.ts";
import styles from "./layout.module.css";

type Edit = (f: (l: Layout) => Layout) => void;
type Props = SessionPartProps & {
  entries: Side[];
  menu: Side[];
  layout: Layout;
  edit: Edit;
  mobile?: {
    shortcuts: ReturnType<typeof useShortcuts>;
    rail: HTMLDivElement | null;
    embedded?: Side;
    launch: (item: Side | ThingId) => void;
  };
  add: (item: Side | ThingId, group: PaneGroupId) => void;
  children: ReactNode;
};
// Keep the pane-close shortcut local to the modal, away from the grid below.
function DialogCommands({ dismiss }: { dismiss: () => void }) {
  useCommand({ id: "pi.layout.close", title: messages.message("closeDialog") }, dismiss);
  return null;
}
export function Views({ session, conversation, entries, menu, layout, edit, mobile, add, children }: Props) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const [titles, setTitles] = useState(new Map<PaneId, { title: string; shows?: TabShows }>());
  const report = useCallback(
    (pane: PaneId, title?: string, shows?: TabShows) =>
      setTitles((old) => {
        const current = old.get(pane);
        if (current?.title === title && current?.shows === shows) return old;
        const next = new Map(old);
        if (title === undefined) next.delete(pane);
        else next.set(pane, { title, shows });
        return next;
      }),
    [],
  );
  // Only a resolved Thing decides whether its view should stay mounted.
  const [kept, setKept] = useState(new Set<PaneId>());
  const keep = useCallback(
    (id: PaneId, value: boolean) =>
      setKept((old) => {
        if (old.has(id) === value) return old;
        const next = new Set(old);
        if (value) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const [adding, setAdding] = useState<PaneGroupId>();
  const makes = useWorkspace(session, ["makes"]);
  const things = useManagedThings(session, { from: "here" });
  const rows =
    things.kind === "ready"
      ? things.rows.filter(
          (r) =>
            !r.fixed && r.letIn && !r.hidden && !layout.views.some((v) => v.thing === r.thing && !v.dialog),
        )
      : [];
  const addable = menu.filter((p) => {
    const existing = p.tabs === "one" && find(layout, p);
    return !existing || existing.dialog;
  });
  const reporters: ReactNode[] = [];
  // Move the live composer between desktop and phone docks, rather than
  // remounting it whenever another mobile view is selected.
  const retainable = new Set<PaneId>([chat]);
  const host = { kind: "session", session } as const;
  const panes: Pane[] = [
    {
      pane: chat,
      title: t("chat"),
      closable: false,
      keepMounted: true,
      shows: {
        host,
        kind: "workspace",
        target: { kind: "workspace", workspace: session },
        workspaceKind: SessionWorkspace.name,
      },
      content: children,
    },
  ];
  for (const view of layout.views) {
    const { pane, part, piece, thing } = view;
    const entry = entries.find((p) => p.part === part);
    if (entry && entry === mobile?.embedded) continue;
    // A Thing reports keepMounted only after its view resolves.
    if (thing || entry?.keepMounted) retainable.add(pane);
    if (entry?.tabName || thing)
      reporters.push(<Title key={pane} session={session} view={view} entry={entry} report={report} />);
    const reported = titles.get(pane);
    panes.push({
      pane,
      shows: entry ? { host, kind: "part", target: undefined, part: entry.part, piece } : reported?.shows,
      title:
        reported?.title ??
        (entry ? (entry.tabTitle(piece) ?? text(entry.title)) : thing ? t("loading") : t("unavailable")),
      icon: entry?.icon,
      closable: true,
      keepMounted: entry?.keepMounted ?? kept.has(pane),
      unseen: !!view.unseen,
      content: (
        <Content
          keep={keep}
          session={session}
          conversation={conversation}
          view={view}
          entry={entry}
          edit={edit}
        />
      ),
    });
  }
  const [docks, setDocks] = useState(new Map<PaneId, DockState>());
  const attach = useCallback(
    (id: PaneId, dock: DockState) =>
      setDocks((old) => {
        const next = new Map(old);
        next.set(id, dock);
        return next;
      }),
    [],
  );
  // Forget closed docks, including a plugin that lost keepMounted on reload.
  useEffect(() => {
    if ([...docks.keys()].some((id) => !retainable.has(id)))
      setDocks((old) => new Map([...old].filter(([id]) => retainable.has(id))));
  }, [retainable, docks]);
  const dialog = panes.find((p) => p.pane === layout.activeDialog);
  function content(p: Pane) {
    return retainable.has(p.pane) ? <Dock id={p.pane} attach={attach} /> : p.content;
  }
  // A soft keyboard may resize only the visual viewport of the modal.
  const viewport = useCallback((node: HTMLDivElement | null) => {
    const visual = window.visualViewport;
    if (!node || !visual) return;
    const resize = () => {
      node.style.setProperty("--floating-top", visual.scale === 1 ? `${visual.offsetTop}px` : "0px");
      node.style.setProperty("--floating-height", visual.scale === 1 ? `${visual.height}px` : "100dvh");
    };
    resize();
    visual.addEventListener("resize", resize);
    visual.addEventListener("scroll", resize);
    return () => {
      visual.removeEventListener("resize", resize);
      visual.removeEventListener("scroll", resize);
    };
  }, []);
  const dismiss = () => edit(dismissDialog);
  function grid() {
    const available = panes.filter((p) => groupOf(layout.tree, p.pane) && !hidden(layout, p.pane));
    return (
      <PaneLayout
        tree={layout.tree}
        focused={layout.focus}
        panes={available.map((p) => ({ ...p, content: content(p) }))}
        onChange={(e) => edit((old) => arrange(old, e))}
        onFocus={(id) => edit((old) => show(old, id))}
        onClose={(ids) => edit((old) => close(old, ids))}
        groupEnd={(group) => (
          <Menu.Root>
            <Menu.Trigger render={<IconButton data-studio-add-view={group} aria-label={t("addTab")} />}>
              <AddIcon />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="start" sideOffset={4}>
                <Menu.Popup>
                  {addable.map((p) => (
                    <Menu.Item
                      key={p.part}
                      icon={<p.icon />}
                      data-studio-pick={p.part}
                      onClick={() => add(p, group)}
                    >
                      {text(p.title)}
                    </Menu.Item>
                  ))}
                  {rows.map((r) => (
                    <Menu.Item key={r.thing} data-studio-thing={r.thing} onClick={() => add(r.thing, group)}>
                      {r.name}
                    </Menu.Item>
                  ))}
                  {things.kind === "failed" && <Menu.Item disabled>{things.error}</Menu.Item>}
                  {makes.kind === "ready" && makes.held.data.makes.length > 0 && (
                    <Menu.Item onClick={() => setAdding(group)}>{t("newThing")}</Menu.Item>
                  )}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      />
    );
  }
  const active = panes.find((p) => p.pane === layout.mobile?.[0]) ?? panes[0]!;
  return (
    <div className={styles.area} data-studio-area={mobile ? active.pane : layout.focus}>
      {!mobile && foldHandles(layout).map(({ edge, x, y }) => (
        <FoldHandle
          key={edge}
          edge={edge}
          x={x}
          y={y}
          expanded={!layout.folded.includes(edge)}
          onToggle={() => edit((old) => toggle(old, edge))}
        />
      ))}
      {reporters}
      {panes
        .filter((p) => retainable.has(p.pane))
        .map((p) => (
          <Retained key={p.pane} dock={docks.get(p.pane)} keep={!!p.keepMounted}>
            {p.content}
          </Retained>
        ))}
      {mobile ? (
        <>
          <MobileNavigation
            rail={mobile.rail}
            panes={panes}
            active={active}
            shortcuts={mobile.shortcuts}
            embedded={mobile.embedded}
            layout={layout}
            edit={edit}
            launch={mobile.launch}
            extra={(dismiss) => (
              <>
                {things.kind === "failed" && <ErrorLine text={things.error} />}
                {(rows.length > 0 || (makes.kind === "ready" && makes.held.data.makes.length > 0)) && (
                  <RowList>
                    {rows.map((r) => (
                      <ChoiceRow
                        key={r.thing}
                        Icon={undefined}
                        data={{ "data-studio-thing": r.thing }}
                        name={r.name}
                        onChoose={() => {
                          dismiss();
                          mobile.launch(r.thing);
                        }}
                      />
                    ))}
                    {makes.kind === "ready" && makes.held.data.makes.length > 0 && (
                      <ChoiceRow
                        Icon={AddIcon}
                        data={{ "data-studio-new-thing": "" }}
                        name={t("newThing")}
                        onChoose={() => dismiss(() => setAdding(groupOf(layout.tree, chat)!.paneGroup))}
                      />
                    )}
                  </RowList>
                )}
              </>
            )}
          />
          <div key={active.pane} className={styles.mobileView} data-studio-mobile-view={active.pane}>
            <PaneShown value={true}>
              <CommandScope>{content(active)}</CommandScope>
            </PaneShown>
          </div>
        </>
      ) : (
        grid()
      )}
      {!mobile && (
        <Modal.Root
          open={!!dialog}
          onOpenChange={(open) => {
            if (!open) dismiss();
          }}
        >
          <Modal.Portal>
            <Modal.Backdrop variant="blur" />
            <Modal.Viewport ref={viewport} className={styles.floatViewport}>
              <Modal.Popup
                className={styles.floating}
                data-studio-floating=""
                aria-label={dialog?.title ?? t("floatingView")}
              >
                {dialog && (
                  <CommandScope modal>
                    <DialogCommands dismiss={dismiss} />
                    <div className={styles.dialogHeader}>
                      <TitleRow
                        name={dialog.title}
                        level={2}
                        mark={dialog.icon && <dialog.icon />}
                        actions={
                          <IconButton
                            aria-label={t("closeDialog")}
                            title={t("closeDialog")}
                            onClick={dismiss}
                          >
                            <CloseIcon />
                          </IconButton>
                        }
                      />
                    </div>
                    <div key={dialog.pane} className={styles.dialogBody}>
                      <PaneShown value={true}>{content(dialog)}</PaneShown>
                    </div>
                  </CommandScope>
                )}
              </Modal.Popup>
            </Modal.Viewport>
          </Modal.Portal>
        </Modal.Root>
      )}
      {adding && (
        <AddThing
          workspace={session}
          onClose={() => setAdding(undefined)}
          onAdded={(added) => {
            if (added.kind === "thing") add(added.thing, adding);
            setAdding(undefined);
          }}
        />
      )}
    </div>
  );
}

type DockState = { target: HTMLElement | null; shown: boolean; scope: ElementCommandScope };
function Dock({ id, attach }: { id: PaneId; attach: (id: PaneId, dock: DockState) => void }) {
  // This scope is a child of the real pane; its parent and default
  // change with desktop/mobile transitions and tab visibility.
  const scope = useKeyedCommandScopes("studio", [id])(id);
  const ref = useRef<HTMLDivElement>(null);
  const shown = usePaneShown();
  useDefaultCommandScope(shown ? scope : undefined);
  useLayoutEffect(() => {
    attach(id, { target: ref.current, shown, scope });
    return () => attach(id, { target: null, shown: false, scope });
  }, [attach, id, shown, scope]);
  return <div className={styles.dock} ref={ref} />;
}
// PaneLayout keeps inactive siblings but unmounts excluded groups. Retain
// only our own scroll box across folds; never inspect the layout's markup.
function Retained({
  dock,
  keep,
  children,
}: {
  keep: boolean;
  dock: DockState | undefined;
  children: ReactNode;
}) {
  const [box] = useState(() => document.createElement("div"));
  const position = useRef(0);
  const target = dock?.target;
  useLayoutEffect(() => {
    if (!target) return;
    box.className = styles.retained;
    box.dataset.studioScroll = "";
    target.append(box);
    const record = () => {
      if (box.clientHeight) position.current = box.scrollTop;
    };
    box.addEventListener("scroll", record);
    const restore = requestAnimationFrame(() => {
      box.scrollTop = position.current;
    });
    return () => {
      cancelAnimationFrame(restore);
      box.removeEventListener("scroll", record);
      box.remove();
    };
  }, [box, target]);
  const scope = dock?.scope;
  useLayoutEffect(() => scope?.ref(box), [scope, box]);
  return dock && (keep || dock.shown)
    ? createPortal(
        <PaneShown value={dock.shown}>
          <CommandScopeProvider scope={dock.scope}>{children}</CommandScopeProvider>
        </PaneShown>,
        box,
      )
    : null;
}

type Item = { view: View; entry: Side | undefined };
function Title({
  session,
  view,
  entry,
  report,
}: Item & { session: SessionId; report: (pane: PaneId, name?: string, shows?: TabShows) => void }) {
  const name = useCallback(
    (value?: string, shows?: TabShows) => report(view.pane, value, shows),
    [view.pane, report],
  );
  useLayoutEffect(() => () => name(undefined), [name]);
  if (view.thing) return <Thing session={session} thing={view.thing} name={name} />;
  return entry?.tabName ? <entry.tabName session={session} onName={name} piece={view.piece} /> : null;
}
function Content({
  session,
  conversation,
  view,
  entry,
  edit,
  keep,
}: SessionPartProps & Item & { edit: Edit; keep: (id: PaneId, value: boolean) => void }) {
  const { pane, piece, thing, unseen } = view;
  const retain = useCallback((v: boolean) => keep(pane, v), [keep, pane]);
  const shown = usePaneShown();
  useEffect(() => {
    if (shown && unseen)
      edit((old) => ({
        ...old,
        views: old.views.map((v) => (v.pane === pane ? { ...v, unseen: false } : v)),
      }));
  }, [shown, unseen, pane, edit]);
  const onPiece = useCallback<OnPiece>((next) => edit((old) => route(old, pane, next)), [edit, pane]);
  return (
    <div
      className={`${styles.hosted} ${entry?.part === "pi.subagents.pane" ? "" : styles.content}`}
      data-studio-view={entry?.part}
    >
      {entry ? (
        <entry.component session={session} conversation={conversation} piece={piece} onPiece={onPiece} />
      ) : thing ? (
        <Thing retain={retain} session={session} thing={thing} piece={piece} onPiece={onPiece} />
      ) : (
        <NotAvailable />
      )}
    </div>
  );
}

// Moving a thing or losing access must also change its title. Ask from
// the session only on refusal, never on a failed or still pending lookup.
function Thing({
  session,
  thing,
  name,
  retain,
  piece,
  onPiece,
}: {
  session: SessionId;
  thing: ThingId;
  name?: (title: string, shows?: TabShows) => void;
  retain?: (v: boolean) => void;
  piece?: readonly string[];
  onPiece?: OnPiece;
}) {
  const { t } = useMessages(messages);
  const place = useHeld(ThingPlace, { thing }, ["workspace"]);
  const home = place.kind === "ready" ? place.held.data.workspace : undefined;
  const here = useLocate(home ? { kind: "thing", workspace: home, thing } : undefined);
  const row = locatedThing(here);
  const fallback =
    place.kind === "unavailable" ||
    (place.kind === "ready" &&
      (!home || here.kind === "unavailable" || (here.kind === "ready" && (!row?.letIn || row.hidden))));
  const fromSession = useLocate(fallback ? { kind: "thing", workspace: session, thing } : undefined);
  const location = fallback ? fromSession : here;
  const live = locatedThing(location);
  const loading = place.kind === "loading" || location.kind === "loading";
  const error =
    place.kind === "failed" ? place.error : location.kind === "failed" ? location.error : undefined;
  const workspace = fallback ? session : home;
  const allowed = !!workspace && live?.letIn && !live.hidden;
  const title = allowed ? live.name : t(loading && !error ? "loading" : "unavailable");
  // Publish the target together with its title, and retract both before paint on loss of access.
  const thingKind = allowed && !loading && !error ? live.kind : undefined;
  useLayoutEffect(() => {
    name?.(
      title,
      workspace && thingKind
        ? {
            kind: "thing",
            host: { kind: "session", session },
            target: { kind: "thing", workspace, thing },
            thingKind,
          }
        : undefined,
    );
  }, [title, name, workspace, thingKind, session, thing]);
  if (name || !piece || !onPiece || !retain) return null;
  if (error) return <ErrorLine text={error} />;
  if (loading) return null;
  return allowed ? (
    <Resolved retain={retain} target={{ kind: "thing", workspace, thing }} piece={piece} onPiece={onPiece} />
  ) : (
    <NotAvailable />
  );
}
const ignoreRetention = () => {};
export function Standalone({ target }: { target: Extract<Target, { kind: "thing" }> }) {
  const [piece, setPiece] = useState<readonly string[]>([]);
  return <Resolved target={target} piece={piece} onPiece={setPiece} retain={ignoreRetention} />;
}

function Resolved({
  retain,
  target,
  piece,
  onPiece,
}: {
  retain: (v: boolean) => void;
  target: Extract<Target, { kind: "thing" }>;
  piece: readonly string[];
  onPiece: OnPiece;
}) {
  const pick = useViewOrder(target, { where: "tab" });
  const keep = pick.kind === "view" && pick.shown.entry.keepMounted;
  useLayoutEffect(() => {
    if (keep) {
      retain(true);
      return () => retain(false);
    }
  }, [keep, retain]);
  if (pick.kind === "loading") return null;
  if (pick.kind === "failed") return <ErrorLine text={pick.error} />;
  if (pick.kind === "settings")
    return <Settings target={target} manage={["opensWith", "move", "delete"]} titled="host" />;
  return pick.kind === "view" ? (
    <HostedView target={target} view={pick.shown.entry.id} piece={piece} onPiece={onPiece} />
  ) : (
    <NotAvailable />
  );
}
