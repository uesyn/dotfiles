import { IconButton, Button, Tabs } from "@earendil-works/elanor-react";
import {
  arr,
  defineFacet,
  nullable,
  obj,
  union,
  ThingId,
  PI_WORKSPACE,
  sessionOf,
  Translations,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AppCannotShow,
  type AppProps,
  type Target,
  locatedThing,
  useKindIcon,
  useNames,
  appView,
  thingPage,
  FolderOpenIcon,
  ForumIcon,
  ChoiceRow,
  RowList,
  ArrowDownwardIcon,
  ArrowUpwardIcon,
  MenuIcon,
  ExpandMoreIcon,
  ChatBubbleIcon,
  CloseIcon,
  SettingsIcon,
  ErrorLine,
  NotAvailable,
  plugin,
  useCommand,
  useLinks,
  useLocate,
  useMessages,
  useNarrowViewport,
  usePageSlot,
  useWorkspace,
  PluginTexts,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle, useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import { Sheet } from "./mobile.tsx";
import { Standalone } from "./views.tsx";
import { Frame } from "./frame.tsx";
import { FoldHandle } from "./handles.tsx";
import { useShell, Repository } from "./workspace.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { StudioMark, Contours } from "./mark.tsx";
import { Studio } from "./plugin.ts";
import { messages, pluginTexts } from "./messages.ts";
import { destination } from "./things.tsx";
import { Sessions } from "./sessions.tsx";
import styles from "./layout.module.css";
import mobileStyles from "./mobile.module.css";

import { slots, StudioDefaults, useDefaults } from "./preferences.tsx";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { StudioPreferences } from "./settings.tsx";
import { Defaults } from "./defaults.ts";

const web = plugin("uesyn.studio");
const last = web.pageSlot<WorkspaceId | null>("last", {
  initial: null,
  stored: { version: 1, schema: nullable(WorkspaceId) },
});
// Keep the original session IDs readable. Thing addresses need the place too:
// its permissions and settings are relative to that place.
type ThingTarget = Extract<Target, { kind: "thing" }>;
type TabRef = WorkspaceId | Pick<ThingTarget, "workspace" | "thing">;
function keyOf(tab: TabRef) {
  return typeof tab === "string" ? tab : `thing:${tab.workspace}:${tab.thing}`;
}
function targetOf(tab: TabRef): Target {
  return typeof tab === "string" ? { kind: "workspace", workspace: tab } : { kind: "thing", ...tab };
}
const tabs = web.pageSlot<TabRef[]>("sessions", {
  initial: [],
  stored: { version: 1, schema: arr(union([WorkspaceId, obj({ workspace: WorkspaceId, thing: ThingId })])) },
});
const info = ["info"] as const;

export default defineFacet((_host, self) => {
  self.contribute(PluginTexts, pluginTexts);
  self.contribute(Translations, messages.translations);
  thingPage(self, Defaults, {
    title: messages.message("defaultsTitle"),
    icon: StudioMark,
    views: [],
    configuration: true,
  });
  preferenceSection(self, {
    name: "studio",
    title: messages.message("title"),
    icon: StudioMark,
    component: StudioPreferences,
  });
  appView(self, {
    id: Studio,
    title: messages.message("title"),
    icon: StudioMark,
    component: StudioView,
    extendIntoTitleBar: true,
  });
});

function StudioView({ root: appRoot, path, focus }: AppProps) {
  const home = useWorkspace(PI_WORKSPACE, info);
  if (focus && focus.kind !== "workspace" && focus.kind !== "thing")
    return <AppCannotShow target={focus} app={Studio} />;
  if (!path.length && home.kind === "failed") return <ErrorLine text={home.error} />;
  if (!path.length && home.kind === "unavailable") return <NotAvailable />;
  // A session cannot host a session list; use its containing workspace.
  const index = path.findIndex((step) => step.workspace === appRoot);
  const scoped = path[index]?.kind === SessionWorkspace.name ? path[index - 1] : path[index];
  const global = home.kind === "ready" ? home.held.data.info : undefined;
  const pi = global?.workspace;
  const root = scoped?.workspace ?? path[0]?.workspace ?? pi;
  if (!root || home.kind === "loading") return null;
  const shell = (
    <Shell
      pi={global?.present ? pi : undefined}
      key={root}
      root={root}
      path={path}
      thing={focus?.kind === "thing" ? focus : undefined}
    />
  );
  return pi ? <StudioDefaults pi={pi}>{shell}</StudioDefaults> : shell;
}

function Shell({
  pi,
  root,
  path,
  thing,
}: {
  thing: ThingTarget | undefined;
  pi: WorkspaceId | undefined;
  root: WorkspaceId;
  path: AppProps["path"];
}) {
  const { t } = useMessages(messages);
  const links = useLinks();
  const phone = useNarrowViewport();
  // The host's shared phone bar owns its own navigation. Leave it alone.
  const hostBar = useSharedPhoneBar();
  const offer = phone && !hostBar;
  const row = path.at(-1);
  const session = row?.kind === SessionWorkspace.name ? row.workspace : undefined;
  const standalone = !session ? thing : undefined;
  const active = session ?? (standalone && keyOf(standalone));
  const selected = locatedThing(useLocate(phone ? standalone : undefined));
  const names = useNames();
  const [side, requestSide] = useState<{ session: WorkspaceId; thing: ThingId }>();
  const base = Math.max(
    0,
    path.findIndex((step) => step.workspace === root),
  );
  const { shell, grip, size, inset, shared } = useShell();

  // Some keyboards shrink only the visual viewport. Keep the whole mobile
  // column (including the drawer) above it, without fighting pinch zoom.
  useLayoutEffect(() => {
    const box = shell.current;
    const visual = window.visualViewport;
    if (!phone || !box || !visual) return;
    const resize = () => {
      const available = visual.offsetTop + visual.height - box.getBoundingClientRect().top;
      box.style.maxHeight = visual.scale === 1 ? `${Math.max(0, available)}px` : "";
    };
    resize();
    visual.addEventListener("resize", resize);
    visual.addEventListener("scroll", resize);
    return () => {
      box.style.maxHeight = "";
      visual.removeEventListener("resize", resize);
      visual.removeEventListener("scroll", resize);
    };
  }, [phone, shell]);
  const [terminalSlot, setTerminalSlot] = useState<HTMLDivElement | null>(null);
  const [lower, setLower] = useState<HTMLDivElement | null>(null);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [personal, fold] = usePageSlot(slots.collapsed);
  const { sidebar } = useDefaults();
  const folded = personal ?? sidebar?.collapsed ?? false;
  const [drawerButton, setDrawerButton] = useState<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState<"sessions" | "filer" | null>(active ? null : "sessions");
  const showMobileList = (show: boolean) => setDrawer(show ? "sessions" : null);
  const visible = phone ? drawer !== null : !folded;
  useEffect(() => setDrawer(active ? null : "sessions"), [active, phone]);
  const add = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [reveal, requestReveal] = useState(0);
  // Answer Coding's existing command in this app's scope only. The + button
  // remains the sole entry point for both Global and projects.
  useCommand({ id: "pi.coding.new-session", title: messages.message("create") }, () => {
    if (phone) showMobileList(true);
    else fold(false);
    requestReveal((n) => n + 1);
  });
  useEffect(() => {
    if (!reveal) return;
    const frame = requestAnimationFrame(() =>
      (add.current && !add.current.disabled ? add.current : list.current)?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [reveal]);
  const usable = useRef(new Set<string>());
  const [opened, save] = usePageSlot(tabs, root);
  const [recent, remember] = usePageSlot(last, root);
  // Only Home resumes a session. Explicit project addresses and deep links win.
  const restore = !row && recent ? recent : undefined;
  const located = useLocate(restore ? { kind: "workspace", workspace: restore } : undefined);
  useEffect(() => {
    if (!restore) return;
    if (located.kind === "ready" && isSessionIn(located.path, root)) {
      links.replace({ kind: "workspace", workspace: restore }, destination);
    } else if (located.kind === "unavailable" || located.kind === "ready") remember(null);
  }, [restore, located, links, remember, root]);
  // Record arrivals only. A close changes the slots before navigation resolves.
  useEffect(() => {
    const ref = session ?? (standalone && { workspace: standalone.workspace, thing: standalone.thing });
    if (!ref) return;
    if (session) remember(session);
    save((before) => (before.some((tab) => keyOf(tab) === active) ? before : [...before, ref]));
  }, [session, standalone?.workspace, standalone?.thing, active, save, remember]);
  function move(id: string, to: string) {
    save((before) => {
      const from = before.findIndex((tab) => keyOf(tab) === id);
      const index = before.findIndex((tab) => keyOf(tab) === to);
      if (from < 0 || index < 0 || from === index) return before;
      const next = before.slice();
      next.splice(index, 0, ...next.splice(from, 1));
      return next;
    });
  }
  function close(id: string, reason: "close" | "delete") {
    const remaining = opened.filter((tab) => keyOf(tab) !== id);
    save(remaining);
    const next = reason === "close" ? remaining.findLast((tab) => usable.current.has(keyOf(tab))) : undefined;
    if (recent === id)
      remember(
        remaining.findLast((tab): tab is WorkspaceId => typeof tab === "string" && usable.current.has(tab)) ??
          null,
      );
    if (active !== id) return;
    const target = targetOf(next ?? standalone?.workspace ?? path.at(-2)?.workspace ?? root);
    if (reason === "delete") links.replace(target, destination);
    else links.open(target, destination);
  }
  const SettingsButton = phone ? Button : IconButton;
  const settings = pi && (
    <SettingsButton
      hierarchy="tertiary"
      data-studio-global-settings=""
      title={t("globalSettings")}
      aria-label={t("globalSettings")}
      onClick={() => links.open({ kind: "workspace", workspace: pi }, { kind: "settings" })}
    >
      <SettingsIcon />
      {phone && t("globalSettings")}
    </SettingsButton>
  );
  const workspaceTabs = (dismiss?: () => void) => (
    <>
      {!opened.length && (
        <div className={styles.welcome}>
          <FolderOpenIcon />
          <span className={styles.label}>{row?.name || t("global")}</span>
        </div>
      )}
      {opened.map((tab, index) => {
        const id = keyOf(tab);
        return (
          <Tab
            key={id}
            tabRef={tab}
            root={root}
            move={move}
            dismiss={dismiss}
            previous={index ? keyOf(opened[index - 1]!) : undefined}
            next={index + 1 < opened.length ? keyOf(opened[index + 1]!) : undefined}
            usable={usable.current}
            active={active === id}
            close={() => {
              if (id === active) dismiss?.();
              close(id, "close");
            }}
          />
        );
      })}
    </>
  );
  const toggleButton = phone ? (
    <IconButton
      className={mobileStyles.toggle}
      data-studio-toggle=""
      aria-pressed={drawer === "sessions"}
      aria-label={t("toggle")}
      onClick={() => showMobileList(drawer !== "sessions")}
    >
      <MenuIcon />
    </IconButton>
  ) : null;
  const rail = (
    <aside className={phone ? mobileStyles.bar : styles.rail} data-studio-view-bar={phone || undefined}>
      {!phone && (
        <div className={styles.brand} title={t("title")}>
          <StudioMark />
        </div>
      )}
      {phone && (
        <>
          {offer ? <TitleBarItem id="uesyn.studio.sessions">{toggleButton}</TitleBarItem> : toggleButton}
          <Sheet
            name="sessions"
            title={t("tabs")}
            placeTrigger={
              offer
                ? (button) => (
                    <TitleBarTitle title={button} subtitle={session ? path.at(-2)?.name : undefined} />
                  )
                : undefined
            }
            trigger={
              offer ? (
                <>
                  <span className={styles.label}>
                    {selected ? names.thing(selected.kind, selected.name) : row?.name || t("title")}
                  </span>
                  <ExpandMoreIcon />
                </>
              ) : (
                <ForumIcon />
              )
            }
          >
            {workspaceTabs}
          </Sheet>
          <div className={mobileStyles.slot} ref={setDrawerButton} />
        </>
      )}
      <div className={phone ? mobileStyles.slot : styles.actions} inert={phone && visible} ref={setArea} />
      {!phone && settings}
    </aside>
  );
  return (
    <div
      ref={shell}
      className={phone ? `${styles.shell} ${mobileStyles.phone}` : styles.shell}
      style={{ "--sidebar": size + "px", "--reserved": Math.max(0, inset) + "px" } as React.CSSProperties}
      data-row={shared ? (inset < 0 ? "below" : "shared") : undefined}
      data-studio=""
      data-phone={phone || undefined}
    >
      {!shared && !phone && <TitleBarTitle title={t("title")} subtitle={path.at(session ? -2 : -1)?.name} />}
      {rail}
      {phone && visible && (
        <button className={styles.backdrop} aria-label={t("toggle")} onClick={() => showMobileList(false)} />
      )}
      <div
        ref={list}
        onKeyDown={(e) => {
          if (
            phone &&
            e.key === "Escape" &&
            !e.defaultPrevented &&
            !e.currentTarget.querySelector(":popover-open")
          )
            showMobileList(false);
        }}
        tabIndex={-1}
        className={styles.sidebar}
        data-studio-sidebar=""
        hidden={!visible}
      >
        <div className={styles.sessionList} hidden={phone && drawer === "filer"}>
          <Sessions
            root={root}
            parentPath={path.slice(0, base).map((step) => step.workspace)}
            target={{
              selected: standalone?.thing,
              openSide: session
                ? (id) => {
                    requestSide({ session, thing: id });
                    showMobileList(false);
                  }
                : undefined,
              onSelect: () => showMobileList(false),
              onRemoved: (id) => {
                if (session === id) close(id, "delete");
              },
              button: add,
              place: path.at(session ? -2 : -1)?.workspace ?? root,
              reveal,
            }}
            active={path.map((step) => step.workspace)}
          />
          {phone && settings && <div className={styles.drawerFooter}>{settings}</div>}
        </div>
        <div
          className={phone ? styles.mobileFiler : styles.lowerSlot}
          hidden={phone && drawer !== "filer"}
          ref={setLower}
        />
        {!phone && grip}
      </div>
      <div className={styles.editor} inert={phone && visible}>
        {!phone && <FoldHandle edge="left" expanded={visible} x={0} y={0.5} onToggle={() => fold(!folded)} />}
        <div className={styles.band}>
          {!phone &&
            (opened.length ? (
              <Tabs.Root className={styles.tabRoot} value={active ?? null}>
                <Tabs.List className={styles.tabs} aria-label={t("tabs")}>
                  {workspaceTabs()}
                </Tabs.List>
              </Tabs.Root>
            ) : (
              <div className={styles.tabRoot}>{workspaceTabs()}</div>
            ))}
          <div className={styles.terminalSlot} ref={setTerminalSlot} />
        </div>
        {session ? (
          <div className={styles.frame}>
            <Frame
              key={session}
              session={sessionOf(session)}
              request={thing?.thing ?? (side?.session === session ? side.thing : undefined)}
              onOpened={() => {
                requestSide(undefined);
                if (thing) links.replace({ kind: "workspace", workspace: session }, destination);
              }}
              rail={area}
              terminalSlot={terminalSlot}
              lower={lower}
              drawer={
                phone
                  ? {
                      button: drawerButton,
                      shown: drawer === "filer",
                      show: (show) => setDrawer(show ? "filer" : null),
                    }
                  : undefined
              }
              sidebarVisible={visible}
              revealSidebar={() => fold(false)}
            />
          </div>
        ) : standalone ? (
          <div className={styles.frame} data-studio-content={standalone.thing}>
            <Standalone key={active} target={standalone} />
          </div>
        ) : (
          <div className={styles.empty} data-studio-empty="">
            <Contours />
            <div className={styles.intro}>
              <StudioMark />
              <h1>{t("title")}</h1>
              <p>{t("empty")}</p>
              {!visible && (
                <Button onClick={() => (phone ? showMobileList(true) : fold(false))}>
                  <ForumIcon />
                  {t("workspace")}
                </Button>
              )}
            </div>
          </div>
        )}
        <div className={styles.status}>
          <span>
            <FolderOpenIcon />
            {t("workspace")}
          </span>
          <span className={styles.label}>
            {path
              .slice(base || 1, session ? -1 : undefined)
              .map((step) => step.name)
              .join("  /  ") || t("global")}
          </span>
          {session && <Repository key={session} session={sessionOf(session)} />}
          <span title={t("tabs")}>
            <ChatBubbleIcon />
            {opened.length}
          </span>
        </div>
      </div>
    </div>
  );
}

function isSessionIn(path: AppProps["path"], root: WorkspaceId) {
  const target = path.at(-1);
  return (
    target?.kind === SessionWorkspace.name && target.present && path.some((step) => step.workspace === root)
  );
}

function Tab({
  dismiss,
  move,
  previous,
  next,
  tabRef,
  active,
  close,
  root,
  usable,
}: {
  root: WorkspaceId;
  dismiss?: () => void;
  usable: Set<string>;
  move: (from: string, to: string) => void;
  previous: string | undefined;
  next: string | undefined;
  tabRef: TabRef;
  active: boolean;
  close: () => void;
}) {
  const links = useLinks();
  const { t } = useMessages(messages);
  const id = keyOf(tabRef);
  const target = targetOf(tabRef);
  const located = useLocate(target);
  const item = locatedThing(located);
  const names = useNames();
  const icon = useKindIcon();
  const Icon = item ? icon(item.kind) : ChatBubbleIcon;
  const row = located.kind === "ready" ? located.path.at(-1) : undefined;
  const [, save] = usePageSlot(tabs, root);
  const [, remember] = usePageSlot(last, root);
  const valid =
    located.kind === "ready" &&
    (typeof tabRef === "string"
      ? isSessionIn(located.path, root)
      : !!item?.letIn &&
        !item.hidden &&
        row?.kind !== SessionWorkspace.name &&
        located.path.some((step) => step.workspace === root));
  const title = item ? names.thing(item.kind, item.name) : row?.name;
  useLayoutEffect(() => {
    if (!valid) return;
    usable.add(id);
    return () => {
      usable.delete(id);
    };
  }, [valid, id, usable]);
  // A failed request can recover. Only prune definitive misses, using functional
  // updates because several tabs may disappear in the same commit.
  useEffect(() => {
    if (valid || (located.kind !== "unavailable" && located.kind !== "ready")) return;
    save((before) => before.filter((tab) => keyOf(tab) !== id));
    remember((before) => (before === id ? null : before));
  }, [valid, located.kind, id, save, remember]);
  const tab = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const item = tab.current;
    const strip = item?.parentElement;
    if (dismiss || !active || !row?.workspace || !item || !strip) return;
    // The right-side controls mount after navigation and shrink the strip.
    // Keep the whole selected tab (including ×) in the remaining space.
    const reveal = () => item.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    observer.observe(item);
    reveal();
    return () => observer.disconnect();
  }, [active, row?.workspace, previous, next, dismiss]);
  if (located.kind === "loading") return null;
  if (dismiss)
    return (
      <div className={mobileStyles.mobileRow}>
        {valid && title ? (
          <RowList>
            <ChoiceRow
              Icon={Icon}
              name={title}
              data={{ "data-studio-tab": id }}
              current={active}
              onChoose={() => {
                dismiss();
                links.open(target, destination);
              }}
            />
          </RowList>
        ) : (
          <NotAvailable />
        )}
        <IconButton
          aria-label={t("moveUp")}
          disabled={!previous}
          onClick={() => previous && move(id, previous)}
        >
          <ArrowUpwardIcon />
        </IconButton>
        <IconButton aria-label={t("moveDown")} disabled={!next} onClick={() => next && move(id, next)}>
          <ArrowDownwardIcon />
        </IconButton>
        <IconButton data-studio-close={id} aria-label={t("close")} onClick={close}>
          <CloseIcon />
        </IconButton>
      </div>
    );
  return (
    <span
      ref={tab}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-studio-tab", id);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-studio-tab")) {
          e.preventDefault();
          e.currentTarget.dataset.drop = "";
        }
      }}
      onDragLeave={(e) => {
        delete e.currentTarget.dataset.drop;
      }}
      onDrop={(e) => {
        delete e.currentTarget.dataset.drop;
        const from = e.dataTransfer.getData("application/x-studio-tab");
        if (from) {
          e.preventDefault();
          move(from, id);
        }
      }}
      onKeyDown={(e) => {
        if (!e.altKey || !e.shiftKey) return;
        const to = e.key === "ArrowLeft" ? previous : e.key === "ArrowRight" ? next : undefined;
        if (to) {
          e.preventDefault();
          move(id, to);
        }
      }}
      className={styles.tab}
      onAuxClick={(event) => {
        if (event.button === 1) close();
      }}
      data-active={active || undefined}
    >
      {valid && title ? (
        <Tabs.Tab
          value={id}
          className={styles.tabTitle}
          data-studio-tab={id}
          aria-current={active || undefined}
          onClick={() => {
            links.open(target, destination);
          }}
        >
          <Icon />
          <span className={styles.label} title={title}>
            {title}
          </span>
        </Tabs.Tab>
      ) : (
        <NotAvailable />
      )}
      <IconButton data-studio-close={id} aria-label={t("close")} onClick={close}>
        <CloseIcon />
      </IconButton>
    </span>
  );
}
