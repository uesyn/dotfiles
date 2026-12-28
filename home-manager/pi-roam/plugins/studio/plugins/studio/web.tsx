import { IconButton, Button, Tabs } from "@earendil-works/elanor-react";
import {
  arr,
  defineFacet,
  nullable,
  PI_WORKSPACE,
  sessionOf,
  Translations,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  AppCannotShow,
  type AppProps,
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
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle, useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import { Sheet } from "./mobile.tsx";
import { Frame } from "./frame.tsx";
import { PanelIcon } from "./tools.tsx";
import { useShell, Repository } from "./workspace.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { StudioMark, Contours } from "./mark.tsx";
import { type ArchiveAction, ArchiveActions, messages, Studio } from "./plugin.ts";
import {
  GlobalSettings,
  ProjectSettings,
  ProjectMake,
  SessionMethods,
  SessionProviders,
  type SessionProvider,
} from "./session-providers.tsx";
import { destination, Sessions } from "./sessions.tsx";
import styles from "./layout.module.css";
import mobileStyles from "./mobile.module.css";

import { slots, StudioDefaults, useDefaults } from "./preferences.tsx";
import { Defaults, ProjectDefaults } from "./defaults.ts";

const web = plugin("local.studio");
const last = web.pageSlot<WorkspaceId | null>("last", {
  initial: null,
  stored: { version: 1, schema: nullable(WorkspaceId) },
});
const tabs = web.pageSlot<WorkspaceId[]>("sessions", {
  initial: [],
  stored: { version: 1, schema: arr(WorkspaceId) },
});
const info = ["info"] as const;

export default defineFacet((host, self) => {
  host.serve(SessionProviders, {
    compose(table, { report }) {
      const providers = new Map<string, SessionProvider>();
      for (const { plugin, value } of table) {
        for (const provider of value) {
          if (!provider.id || providers.has(provider.id)) {
            report({ message: `Invalid or duplicate session provider: ${provider.id}`, plugins: [plugin] });
          } else providers.set(provider.id, provider);
        }
      }
      return [...providers.values()];
    },
  });
  host.serve(ArchiveActions, {
    compose(table, { report }) {
      const actions = new Map<string, ArchiveAction>();
      for (const { plugin, value } of table) {
        for (const item of value) {
          if (actions.has(item.id))
            report({ message: `Duplicate archive action: ${item.id}`, plugins: [plugin] });
          else actions.set(item.id, item);
        }
      }
      return [...actions.values()].sort((a, b) => a.order - b.order);
    },
  });
  self.contribute(Translations, messages.translations);
  thingPage(self, ProjectDefaults, {
    title: messages.message("methodSettings"),
    make: { component: ProjectMake },
    settings: { component: ProjectSettings, read: ["settings"] as const },
    icon: StudioMark,
    views: [],
    configuration: true,
  });
  thingPage(self, Defaults, {
    title: messages.message("defaultsTitle"),
    settings: { component: GlobalSettings, read: ["preferences"] as const },
    icon: StudioMark,
    views: [],
    configuration: true,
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
  if (focus && focus.kind !== "workspace") return <AppCannotShow target={focus} app={Studio} />;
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
    <SessionMethods pi={pi ?? path.at(-1)?.workspace ?? root}>
      <Shell pi={global?.present ? pi : undefined} key={root} root={root} path={path} />
    </SessionMethods>
  );
  return pi ? <StudioDefaults pi={pi}>{shell}</StudioDefaults> : shell;
}

function Shell({
  pi,
  root,
  path,
}: {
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
  const [panels, setPanels] = useState<HTMLDivElement | null>(null);
  const [lower, setLower] = useState<HTMLDivElement | null>(null);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [personal, fold] = usePageSlot(slots.collapsed);
  const { sidebar } = useDefaults();
  const folded = personal ?? sidebar?.collapsed ?? false;
  const [customize, setCustomize] = useState<HTMLDivElement | null>(null);
  const [drawerButton, setDrawerButton] = useState<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState<"sessions" | "filer" | null>(session ? null : "sessions");
  const showMobileList = (show: boolean) => setDrawer(show ? "sessions" : null);
  const visible = phone ? drawer !== null : !folded;
  useEffect(() => setDrawer(session ? null : "sessions"), [session, phone]);
  const add = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [reveal, requestReveal] = useState(0);
  // Answer Coding's existing command in this app's scope only. The + button
  // remains the sole entry point, including for a saved Worktrees choice.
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
  const usable = useRef(new Set<WorkspaceId>());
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
    if (!session) return;
    remember(session);
    save((before) => (before.includes(session) ? before : [...before, session]));
  }, [session, save, remember]);
  function move(id: WorkspaceId, to: WorkspaceId) {
    save((before) => {
      const from = before.indexOf(id),
        index = before.indexOf(to);
      if (from < 0 || index < 0 || from === index) return before;
      const next = before.slice();
      next.splice(from, 1);
      next.splice(index, 0, id);
      return next;
    });
  }
  function close(id: WorkspaceId) {
    const remaining = opened.filter((tab) => tab !== id);
    save(remaining);
    const next = remaining.findLast((tab) => usable.current.has(tab));
    if (recent === id) remember(next ?? null);
    if (session === id)
      links.open({ kind: "workspace", workspace: next ?? path.at(-2)?.workspace ?? root }, destination);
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
  const sessionTabs = (dismiss?: () => void) => (
    <>
      {!opened.length && (
        <div className={styles.welcome}>
          <FolderOpenIcon />
          <span className={styles.label}>{row?.name || t("global")}</span>
        </div>
      )}
      {opened.map((id, index) => (
        <Tab
          key={id}
          id={id}
          root={root}
          move={move}
          dismiss={dismiss}
          previous={opened[index - 1]}
          next={opened[index + 1]}
          usable={usable.current}
          active={session === id}
          close={() => {
            if (id === session) dismiss?.();
            close(id);
          }}
        />
      ))}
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
  ) : (
    <IconButton
      data-studio-toggle=""
      aria-pressed={visible}
      aria-label={t("toggle")}
      title={t("toggle")}
      onClick={() => fold(!folded)}
    >
      <ForumIcon />
    </IconButton>
  );
  const rail = (
    <aside className={phone ? mobileStyles.bar : styles.rail} data-studio-view-bar={phone || undefined}>
      {!phone && (
        <div className={styles.brand} title={t("title")}>
          <StudioMark />
        </div>
      )}
      {offer ? <TitleBarItem id="local.studio.sessions">{toggleButton}</TitleBarItem> : toggleButton}
      {phone && (
        <>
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
                  <span className={styles.label}>{row?.name || t("title")}</span>
                  <ExpandMoreIcon />
                </>
              ) : (
                <ForumIcon />
              )
            }
          >
            {sessionTabs}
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
      className={styles.shell}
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
              onSelect: () => showMobileList(false),
              onRemoved: (id) => {
                if (session === id) close(id);
              },
              button: add,
              place: path.at(session ? -2 : -1)?.workspace ?? root,
              reveal,
            }}
            present={path[base]?.present ?? true}
            active={path.map((step) => step.workspace)}
          />
          {phone && (
            <div className={styles.drawerFooter}>
              <div ref={setCustomize} />
              {settings}
            </div>
          )}
        </div>
        <div
          className={phone ? styles.mobileFiler : styles.lowerSlot}
          hidden={phone && drawer !== "filer"}
          ref={setLower}
        />
        {!phone && grip}
      </div>
      <div className={styles.editor} inert={phone && visible}>
        <div className={styles.band}>
          {!phone &&
            (opened.length ? (
              <Tabs.Root className={styles.tabRoot} value={session ?? null}>
                <Tabs.List className={styles.tabs} aria-label={t("tabs")}>
                  {sessionTabs()}
                </Tabs.List>
              </Tabs.Root>
            ) : (
              <div className={styles.tabRoot}>{sessionTabs()}</div>
            ))}
          <div className={styles.panels}>
            <IconButton
              aria-pressed={visible}
              title={t("toggle")}
              aria-label={t("toggle")}
              onClick={() => fold(!folded)}
            >
              <PanelIcon edge="left" />
            </IconButton>
            <div ref={setPanels} />
          </div>
        </div>
        {session ? (
          <div className={styles.frame}>
            <Frame
              key={session}
              session={sessionOf(session)}
              rail={area}
              panels={panels}
              lower={lower}
              drawer={
                phone
                  ? {
                      button: drawerButton,
                      customize,
                      shown: drawer === "filer",
                      show: (show) => setDrawer(show ? "filer" : null),
                    }
                  : undefined
              }
              sidebarVisible={visible}
              revealSidebar={() => fold(false)}
            />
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
                  {t("sessions")}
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
  id,
  active,
  close,
  root,
  usable,
}: {
  root: WorkspaceId;
  dismiss?: () => void;
  usable: Set<WorkspaceId>;
  move: (from: WorkspaceId, to: WorkspaceId) => void;
  previous: WorkspaceId | undefined;
  next: WorkspaceId | undefined;
  id: WorkspaceId;
  active: boolean;
  close: () => void;
}) {
  const links = useLinks();
  const { t } = useMessages(messages);
  const located = useLocate({ kind: "workspace", workspace: id });
  const row = located.kind === "ready" ? located.path.at(-1) : undefined;
  const [, save] = usePageSlot(tabs, root);
  const [, remember] = usePageSlot(last, root);
  const valid = located.kind === "ready" && isSessionIn(located.path, root);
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
    save((before) => before.filter((tab) => tab !== id));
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
        {row?.kind === SessionWorkspace.name ? (
          <RowList>
            <ChoiceRow
              Icon={ChatBubbleIcon}
              name={row.name}
              data={{ "data-studio-tab": id }}
              current={active}
              onChoose={() => {
                dismiss();
                links.open({ kind: "workspace", workspace: id }, destination);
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
          move(from as WorkspaceId, id);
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
      {row?.kind === SessionWorkspace.name ? (
        <Tabs.Tab
          value={id}
          className={styles.tabTitle}
          data-studio-tab={id}
          aria-current={active || undefined}
          onClick={() => {
            links.open({ kind: "workspace", workspace: id }, destination);
          }}
        >
          <ChatBubbleIcon />
          <span className={styles.label} title={row.name}>
            {row.name}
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
