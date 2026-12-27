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
  Switch from **Active** to **Archive** above the list to find archived sessions
  by session or project name. The archive count shows loaded sessions; a +
  means there are older entries to load. Searching automatically loads
  older pages until the archive is exhausted or loading fails. Press Esc to clear the search.
  **Restore** returns a session to its original place without leaving Archive.
  Only people with Move permission there see Restore. **Restore session…**
  in the command menu also restores and opens the session.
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
  use **View icons** to change icons across Studio. The first visible item comes first. Hiding a shortcut does
  not remove its native menu entry, change file links or close an open view.
- The status bar shows the project, current branch (or folder) and tab count.
  Click the branch to refresh. Studio reads Pi's VCS stack for the active
  session's main conversation on open or location change. The session list
  shows last-seen branches for sessions visited on this page, not live
  background queries. Hide these labels under **Customize layout**.

## Studio defaults

Set `kinds["local.studio.defaults"].value` in the Pi's `pi.json` (see
`../../settings.nix` for Home Manager). This is the value, not a whole file:

```json
{
  "sidebar": { "width": 260, "collapsed": false, "lowerHeight": 44 },
  "sessions": { "showBranches": true },
  "layout": {
    "filer": "pi.files.pane",
    "center": [],
    "right": ["pi.vcs.changes"],
    "below": [],
    "bottom": ["pi.terminals.pane"]
  },
  "activityBar": { "order": ["pi.files.pane", "pi.vcs.changes"], "hidden": [] },
  "icons": { "pi.vcs.changes": "branch" }
}
```

All fields are optional. Pi pushes each changed top-level group to Global
as a unit. Removing a group from the file leaves its last value in Global;
set it to `{}` to clear it. Run `pi-roam config check` to see the policy report.

- `sidebar.width` is 192–520 pixels, further limited by the viewport;
  `lowerHeight` is 20–80 percent of the sidebar. `sessions` only affects the list.
- Layout uses singleton menu view IDs. `"filer": null` (or `""`) disables
  the Filer. Without a Filer setting, Files goes there only if not assigned
  elsewhere.
  `right` and `below` are upper and lower right. Empty arrays preserve
  automatic suggestions. A repeated view goes to the first of Filer, Center,
  Upper right, Lower right and Bottom. Per-conversation views like Subagents
  open on demand, not as defaults.
- Activity bar lists unranked tools after `order`. `hidden` wins even for a
  ranked tool. Reordering skips unavailable plugins without moving their slots.
  `icons` maps view IDs to `folder`, `branch`, `chat` or `columns`, independently
  of shortcut visibility. **View icons → Default** inherits the configured icon
  for that view; **Original icon** uses the plugin's own icon instead.
- Personal choices in this browser override Global, then Studio falls back to
  built-in defaults. Layout overrides apply per zone (including empty lists).
  Personal assignments win over conflicting Global placements. Icons override per view.
  **Customize layout → Reset Studio preferences** clears these overrides, not
  session tabs, splits, or folds. The usual Center opening rule still applies.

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
the optional integration test. Browser tests stage the Studio sources outside
`node_modules` so Pi Roam resolves the host API, not the local development copy.
To test the Threads shortcut with the bottom panel open and folded, set
`STUDIO_THREADS` to the prepared `../review-workbench/` package root (not its `threads/`
subdirectory). This loads all four plugins including the generated PDF assets.
