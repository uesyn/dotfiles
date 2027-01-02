import { Button, IconButton } from "@earendil-works/elanor-react";
import { SessionElevations, NO_TIME, type SessionId, type ThingId } from "@earendil-works/pi-roam/v1";
import { messages as codingMessages } from "@earendil-works/pi-roam/v1/coding";
import { ShownThings } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import {
  createPortal,
  useComponent,
  plugin,
  CommandScope,
  useAction,
  Menu,
  BoltIcon,
  ErrorLine,
  NotAvailable,
  slotOf,
  useEvents,
  useHost,
  useMessageText,
  useHeld,
  useMessages,
  usePageSlot,
  useRegistry,
  useWorkspace,
  type SidePartToken,
} from "@earendil-works/pi-roam/v1/web";
import { SessionHere } from "@earendil-works/pi-roam/v1/web/coding";
import {
  useConversationLocation,
  MainConversationOf,
  NOT_TOLD,
  SessionPlaceCommands,
  type MainConversationTold,
} from "@earendil-works/pi-roam/v1/web/sessions";
import {
  SubagentsBar,
  ConversationCommands,
  SubagentAddress,
  SubagentPane,
} from "@earendil-works/pi-roam/v1/web/subagents";
import { TargetCommands } from "@earendil-works/pi-roam/v1/web/things";
import { groupOf, PaneShown, type PaneGroupId } from "@earendil-works/pi-roam/v1/web/layout";
import {
  SessionParts,
  SessionSideProvider,
  OpenConversationProvider,
  SessionCommands,
  Transcript,
  SessionComposer,
  TranscriptDock,
  AttachDrop,
  useMarkRead,
  type Quote,
  type SessionComposerHandle,
  type SessionPartProps,
  type SessionSide,
  type SideOpenOptions,
  type SessionPart,
  type OpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useDefaultsReady } from "./preferences.tsx";
import { Actions, useTools, useShortcuts, type Targets } from "./tools.tsx";
import {
  applyCenter,
  chat,
  layoutSlot,
  close,
  open,
  show,
  find,
  dismissDialog,
  selectMobile,
  route,
} from "./panels.ts";
import { LowerPane, type Side } from "./lower.tsx";
import { zones, files, explorer, revealExplorer } from "./view-preferences.ts";
import { usePlacement } from "./placement.ts";
import type { Drawer } from "./mobile.tsx";
import { Views } from "./views.tsx";
import { messages } from "./messages.ts";
import styles from "./layout.module.css";

// Optional by name: Studio is also distributed without the review suite.
const reviewMode = plugin("uesyn.changes").component<SessionPartProps & { compact: boolean }>("review-mode");

// The host follows the live workspace and main agent rather than caching a
// session object. Never write defaults before the person's slot has loaded.
type FrameTargets = Targets & { drawer?: Drawer; request: ThingId | undefined; onOpened: () => void };
export function Frame({ session, ...targets }: FrameTargets & { session: SessionId }) {
  const { t } = useMessages(messages);
  const held = useWorkspace(session, []);
  const parts = useRegistry(SessionParts);
  const [{ main, agent }, tell] = useState<MainConversationTold>(NOT_TOLD);
  const slot = slotOf(useHost(), layoutSlot, session);
  const ready = useSyncExternalStore(slot.subscribe, slot.ready);
  const denied = held.kind === "unavailable";
  useEffect(() => {
    if (denied) slot.remove();
  }, [denied, slot]);
  return (
    <>
      <MainConversationOf session={session} onTold={tell} />
      {denied || agent?.kind === "unavailable" ? (
        <NotAvailable />
      ) : held.kind === "failed" ? (
        <ErrorLine text={held.error} />
      ) : agent?.kind === "failed" ? (
        <ErrorLine text={agent.error} />
      ) : !main || !parts || !ready || held.kind !== "ready" ? (
        <span role="status">{t("loading")}</span>
      ) : (
        <Area key={main} {...targets} session={session} conversation={main} parts={parts} />
      )}
    </>
  );
}

function Area({
  session,
  conversation,
  parts,
  ...targets
}: SessionPartProps & FrameTargets & { parts: readonly SessionPart[] }) {
  useHeld(SessionPresence, { session }, []);
  const [layout, edit] = usePageSlot(layoutSlot, session);
  const { drawer } = targets;
  const phone = !!drawer;
  const Review = useComponent(reviewMode);
  const reviewTarget = drawer ? drawer.button : targets.terminalSlot;
  const text = useMessageText();
  const { entries, menu, singles } = useTools(parts);
  const placement = usePlacement(singles, session);
  const shortcuts = useShortcuts(menu, phone);
  const { plans, left, closed, setClosed } = placement;
  // Phone owns the configured singleton even when it is already a desktop
  // tab. Use that tab's route without moving it out of its desktop group.
  const embedded = targets.lower
    ? singles.find((p) => p.part === left && (phone || !find(layout, p)))
    : undefined;
  const existing = embedded && find(layout, embedded);
  const [visited, visit] = useState<string>();
  useEffect(() => {
    if (drawer?.shown && embedded) visit(embedded.part);
  }, [drawer?.shown, embedded?.part]);
  const [filer, setFiler] = useState<{ part: string; piece: readonly string[] }>();
  const ready = useDefaultsReady();
  // A dismissed Explorer dialog must not permanently block a new Filer assignment.
  const formerDialog = layout.views.find(
    (v) => v.dialog && v.part === left && v.pane !== layout.activeDialog,
  );
  useEffect(() => {
    if (!ready || phone || !formerDialog) return;
    setFiler({ part: left, piece: formerDialog.piece });
    edit((old) => close(old, [formerDialog.pane]));
  }, [ready, phone, formerDialog, left, edit]);
  // Remember which defaults this session has already seen: closing or
  // dragging a configured tab is not an invitation to create it again.
  const center = plans.center;
  useEffect(() => {
    if (!ready) return;
    const next = applyCenter(layout, center.configured, center.targets);
    if (next !== layout)
      edit((old) => (old === layout ? next : applyCenter(old, center.configured, center.targets)));
  }, [ready, center, layout, edit]);
  function launch(item: Side | ThingId, value?: unknown, options?: SideOpenOptions, group?: PaneGroupId) {
    if (drawer && targets.sidebarVisible && item !== embedded && options?.focus !== false) drawer.show(false);
    if (typeof item === "string") {
      edit((old) => open(old, item, group ?? "right", options, undefined, phone));
      return;
    }
    // An explicit group + takes precedence over the sidebar default. The
    // single Filer instance yields to that tab until the tab is closed.
    const piece =
      value !== undefined
        ? item.pieceOf(value)
        : embedded === item && group && filer?.part === item.part
          ? filer.piece
          : undefined;
    if (embedded === item && !group) {
      if (piece) {
        if (existing) edit((old) => route(old, existing.pane, piece));
        else setFiler({ part: item.part, piece });
      }
      if (drawer) {
        if (options?.focus !== false) drawer.show(true);
        return;
      }
      if (options?.focus !== false) {
        edit(dismissDialog);
        targets.revealSidebar();
        setClosed(false);
      }
      return;
    }
    const assigned = zones.find((z) => plans[z].targets.includes(item));
    edit((old) => {
      const peer = item.placement === "grouped" ? find(old, item) : undefined;
      const alongside = peer && groupOf(old.tree, peer.pane)?.paneGroup;
      return open(
        old,
        item,
        group ??
          assigned ??
          alongside ??
          (item.placement === "below" ? "bottom" : item.placement === "grouped" ? "center" : "right"),
        options,
        piece,
        phone,
      );
    });
  }
  // A stable side is important: plugins may subscribe to events or register
  // commands for the lifetime of this area, not on every divider adjustment.
  const area = useId();
  const where = useConversationLocation(session, conversation);
  const root = where.kind === "ready" ? where.chosen : null;
  const latest = useRef({ launch, entries, root, conversation });
  useLayoutEffect(() => {
    latest.current = { launch, entries, root, conversation };
  });
  const side = useMemo<SessionSide>(
    () => ({
      area,
      open(token: SidePartToken<unknown> | ThingId, value?: unknown, opts?: SideOpenOptions) {
        const host = latest.current;
        if (typeof token === "string") host.launch(token, undefined, value as SideOpenOptions);
        else {
          if (token.part === files && revealExplorer(value, host.conversation, host.root)) {
            const filer = host.entries.find((e) => e.part === explorer);
            // Only an unaddressed open should keep Explorer's previous conversation.
            if (filer) return host.launch(filer, value === undefined ? undefined : host.conversation, opts);
          }
          const entry = host.entries.find((e) => e.part === token.part);
          if (entry) host.launch(entry, value, opts);
        }
      },
    }),
    [area],
  );
  const { request } = targets;
  const onOpened = useEffectEvent(targets.onOpened);
  useEffect(() => {
    if (!request) return;
    side.open(request);
    onOpened();
  }, [request, side]);
  const talk = useCallback<OpenConversation>(
    (key) => {
      if (key === conversation) edit((old) => (phone ? selectMobile(old, chat) : show(old, chat)));
      else side.open(SubagentPane, key);
    },
    [conversation, edit, side, phone],
  );
  const events = useHeld(ShownThings, { session }, []);
  const read = events.kind === "ready" ? events.held.can.read : undefined;
  useEvents(read?.shown, ({ value }) => side.open(value.thing, { focus: false }));
  useEvents(read?.shownPart, ({ value }) =>
    side.open({ part: value.part } as SidePartToken<string>, value.value, { focus: false }),
  );
  return (
    <SessionSideProvider value={side}>
      <OpenConversationProvider value={talk}>
        <SubagentAddress value={null}>
          {Review &&
            reviewTarget &&
            createPortal(
              <Review session={session} conversation={conversation} compact={phone} />,
              reviewTarget,
            )}
          {drawer &&
            embedded &&
            drawer.button &&
            createPortal(
              <IconButton
                data-studio-filer={embedded.part}
                aria-label={text(embedded.title)}
                aria-pressed={drawer.shown}
                onClick={() => drawer.show(!drawer.shown)}
              >
                <embedded.icon />
              </IconButton>,
              drawer.button,
            )}
          {drawer &&
            embedded &&
            targets.lower &&
            (drawer.shown || (visited === embedded.part && embedded.keepMounted)) &&
            createPortal(
              <PaneShown value={drawer.shown}>
                <CommandScope>
                  <div className={styles.hosted} data-studio-drawer-view={embedded.part}>
                    <embedded.component
                      key={embedded.part}
                      session={session}
                      conversation={conversation}
                      piece={existing?.piece ?? (filer?.part === embedded.part ? filer.piece : [])}
                      onPiece={(piece) =>
                        existing
                          ? edit((old) => route(old, existing.pane, piece))
                          : setFiler({ part: embedded.part, piece })
                      }
                    />
                  </div>
                </CommandScope>
              </PaneShown>,
              targets.lower,
            )}
          {!phone && (
            <Actions
              {...targets}
              layout={layout}
              edit={edit}
              shortcuts={shortcuts}
              placement={placement}
              embedded={embedded}
              openTool={(p) => launch(p)}
            />
          )}
          {!phone &&
            embedded &&
            targets.lower &&
            createPortal(
              <LowerPane
                key={embedded.part}
                entry={embedded}
                session={session}
                conversation={conversation}
                title={text(embedded.title)}
                shown={targets.sidebarVisible}
                collapsed={closed}
                toggle={() => setClosed(!closed)}
                piece={filer?.part === embedded.part ? filer.piece : []}
                onPiece={(piece) => setFiler({ part: embedded.part, piece })}
              />,
              targets.lower,
            )}
          <Views
            session={session}
            conversation={conversation}
            entries={entries}
            menu={menu}
            layout={layout}
            edit={edit}
            mobile={drawer && { rail: targets.rail, embedded, launch, shortcuts }}
            add={(item, group) => launch(item, undefined, undefined, group)}
          >
            <Talk session={session} conversation={conversation} parts={parts} />
          </Views>
          <SessionPlaceCommands session={session} />
          <ConversationCommands session={session} />
          <SessionCommands session={session} conversation={conversation} />
          <TargetCommands target={{ kind: "workspace", workspace: session }} />
        </SubagentAddress>
      </OpenConversationProvider>
    </SessionSideProvider>
  );
}

const Talk = memo(function Talk({
  session,
  conversation,
  parts,
}: SessionPartProps & { parts: readonly SessionPart[] }) {
  const { onShown, error } = useMarkRead(session);
  const composer = useRef<SessionComposerHandle>(null);
  const feed = useHeld(AgentConversation, { session, conversation }, []);
  const writes = feed.kind === "ready" && !!feed.held.can.send;
  const quote = useCallback((value: Quote) => composer.current?.quote(value), []);
  const model = useCallback(() => composer.current?.pickModel(), []);
  if (feed.kind === "unavailable") return <NotAvailable />;
  if (feed.kind === "failed") return <ErrorLine text={feed.error} />;
  return (
    <AttachDrop to={composer}>
      <div className={styles.conversation}>
        {error && <ErrorLine text={error} />}
        <Transcript
          session={session}
          conversation={conversation}
          onShown={onShown}
          onQuote={writes ? quote : undefined}
          onPickModel={writes ? model : undefined}
        />
        <TranscriptDock>
          {feed.kind === "ready" && (
            <div className={styles.presence}>
              <div>
                <SubagentsBar session={session} />
              </div>
              {parts.map((p) =>
                p.slot === "header" ? (
                  <p.component key={p.part} session={session} conversation={conversation} />
                ) : null,
              )}
              <Access session={session} />
              <SessionHere session={session} />
            </div>
          )}
          {writes && <SessionComposer ref={composer} session={session} conversation={conversation} />}
        </TranscriptDock>
      </div>
    </AttachDrop>
  );
});

// Keep temporary Admin grants visible next to Share. The server decides
// which places the reader may see and where they can take access back.
function Access({ session }: { session: SessionId }) {
  const { t } = useMessages(codingMessages);
  const state = useHeld(SessionElevations, { workspace: session }, ["elevations"]);
  const held = state.kind === "ready" ? state.held : undefined;
  const rows = held?.data.elevations.rows;
  const action = useAction(held?.plain);
  if (state.kind === "failed") return <ErrorLine text={state.error} />;
  if (!rows?.length || !held) return null;
  const allowed = rows.filter((r) => r.takeBack);
  function revoke(items: typeof allowed) {
    void action.run(async (ctx) => {
      for (const item of items) await held?.plain.takeBack({ workspace: item.at }, ctx);
    });
  }
  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              hierarchy="tertiary"
              className={styles.access}
              aria-label={t("elevatedCount", rows.length)}
            />
          }
        >
          <BoltIcon />
          {rows.length}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup>
              {rows.map((r) => {
                const description =
                  r.until === NO_TIME
                    ? r.by
                      ? t("elevatedByOpen", r.by)
                      : t("elevatedOpen")
                    : r.by
                      ? t("elevatedByUntil", r.by, r.until)
                      : t("elevatedUntil", r.until);
                return (
                  <Menu.Item key={r.at} disabled={action.pending || !r.takeBack} onClick={() => revoke([r])}>
                    {t("elevatedAt", r.place)} · {description}
                    {r.takeBack ? " · " + t("elevatedTakeBack") : ""}
                  </Menu.Item>
                );
              })}
              {allowed.length > 1 && (
                <Menu.Item disabled={action.pending} onClick={() => revoke(allowed)}>
                  {t("elevatedTakeBackAll")}
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <ErrorLine text={action.error} />
    </>
  );
}
