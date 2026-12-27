# Studio

A session-oriented app for Pi Roam 1.12. Install this directory on its own,
select **Studio** from the app switcher, or open `/?app=local.studio.app`.
Studio itself does not change Home, Opens with or the Coding app. On a workspace or
session URL, replace the `app` query parameter and omit Coding-specific routes.

- Expand a project and use **+** to create a session there. Global has its
  own **+**. The button requires session creation access. The ordinary action
  uses session defaults; the first message names the session. Studio never
  mounts a pre-session composer. In Studio the standard **New session** command reveals the list and focuses
  the current place's **+** if available. It does not create a session or change apps.
- With the optional Worktrees plugin, select **New session with worktree…**
  or **Worktrees** (existing checkout picker and management) before pressing
  **+**. Studio uses these public Coding rail actions, not the plugin's source.
  The selection is saved per project and person on this device. If the action
  disappears, pick another method; there is no automatic fallback to Local.
- Open **⋯** on a session, right-click it, or focus it and press Shift+F10
  or the Menu key. The menu targets that row without selecting it. Depending
  on permissions it offers Rename, Move, Share, Settings, Archive and Delete.
  Archive is reversible via **Restore session…** in the command menu.
  **Delete session…** asks for confirmation and permanently removes the session
  and its contents for everyone, not the Git checkout or branch. The optional
  **Delete with worktree…** opens Worktrees' separate review and confirmation.
- Select a session or an open tab to work in it. Middle-click or use × to close. Closing a tab does not
  archive or delete anything. Closing the last tab leaves an empty editor.
  Launching Studio at Home resumes the last accessible session when possible;
  explicit workspace links take precedence. Tabs store IDs, not conversation
  state. When a project opens with Studio, the list and saved tabs are scoped
  to that project. Unavailable or moved-out tabs are dropped; transient lookup
  errors do not delete tabs. Only the active session is mounted. Studio layouts are
  independent of Coding. Standard message drafts persist across switches; other
  unsaved state inside an unmounted plugin view may be lost.

## Layout and tools

- In a desktop browser the session tabs share the title row when space allows.
  Session tabs switch workspaces; the tabs below them switch views.
  Drag a session tab or focus it and press Alt+Shift+Left/Right to move it.
- Use the speech bubbles to toggle the session list. Drag its edge or focus
  the separator and use Left/Right to resize. Double-click or press Home to
  reset the width. Width, visibility and tab order survive reloads. On a phone
  the toolbar runs across the top; tap outside the list to dismiss it.
- On desktop, Sessions stays above Files. Each section scrolls separately.
  Drag their divider or focus it and use Up/Down. Double-click or Home
  resets the height. Click the lower title or its shortcut to fold it.
  The ratio is saved in this browser; folding is per session. The phone
  drawer and an empty editor show only Sessions.
- Open **Customize layout** from the activity bar chevron. **Filer** chooses
  one view under Sessions, or **Off**. Use **Add tab** and × for Center,
  Upper right, Lower right and Bottom. A single-tab menu view can be assigned
  once; the arrow in the picker names the previous section. Adding a Center
  default opens its tab once per session, without taking focus. Other defaults
  apply when creating a panel or opening a new tab. Changing the defaults
  never moves or closes existing tabs. Close an existing tab to let its new
  default (including Filer) take effect.
- All tabs in the editor, including Chat, can be dragged between groups or
  to a group's edge to split it. Chat cannot be closed. The **+** on a group
  opens a view there, lists available session things, and offers New… where
  allowed. Singletons already open are not duplicated. Files open as previews
  next to Chat or other open files. Double-click a preview tab to keep it.
- The right and bottom buttons fold or restore **all** groups on that side of
  Chat, without closing tabs or losing split sizes. A new right column normally
  starts with Changes (Files if available); the bottom starts with Terminals.
  A lower-right group fills the column when alone. Add an upper tab to split it.
  Closing the last upper tab and folding the column does not reopen that tab.
  There is no prerequisite tab for a split. If all the defaults are already
  open elsewhere and no such panel exists, its button is disabled.
- The activity bar opens individual tools. A shortcut reveals an existing tab
  where you left it, otherwise it uses the configured location or the plugin's
  placement. Click an active singleton again to close it. On phones tap **+**
  for other open views when the chip row is compact.
- Expand **Activity bar** to reorder shortcuts with ↑/↓, hide them or
  change their icons. The first visible item comes first. Hiding a shortcut does
  not remove its native menu entry, change file links or close an open view.
- The status bar shows the project, current branch (or folder) and tab count.
  Click the branch to refresh. Studio reads Pi's VCS stack for the active
  session's main conversation on open or location change. The session list
  shows last-seen branches for sessions visited on this page, not live
  background queries. Hide these labels under **Customize layout**.

## Hosting and persistence

`frame.tsx` composes the public Transcript, Composer, session commands,
subagent bar, presence and sharing components. Readers without Send have no
composer. Agent requests open in the background; selecting the corresponding
tab brings the view forward. Settings opens the standard Settings face.

`panels.ts` applies public `PaneLayout` edits and stores the `PaneNode`, view
routes, selection and folds together per person, device and session. Studio
keeps its existing view preferences, but does not read or modify Coding's
private layout. Older splits made inside Coding's `SessionFrame` stay there.
`views.tsx` resolves registered side entries and authorized `HostedView`s.
Studio keeps its own scroll containers for views requesting `keepMounted`
across folds. It does not inspect Pi Roam's DOM or automate its menus.
A plugin relying on Coding's `useSessionTabs()` should handle its absence in
other apps. The browser address identifies the session, not the active pane;
use Coding for Coding-specific deep links.

Studio does not require other local plugins. An owner can choose Studio under
**Preferences → This Pi → Start app** to make it the default at `/`.

## Tests

Install development dependencies with `npm install --ignore-scripts`, then run
`npm run typecheck`. Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` before
`npm test`. Set `STUDIO_WORKTREES` to a Worktrees plugin directory to also run
the optional integration test. To test the Threads shortcut with the bottom panel open and folded, set
`STUDIO_THREADS` to the prepared `../review/` package root (not its `threads/`
subdirectory). This loads all four plugins including the generated PDF assets.
