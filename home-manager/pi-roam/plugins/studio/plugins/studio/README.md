# Studio

A session-oriented app for Pi Roam 1.12. Install Studio Suite,
select **Studio** from the app switcher, or open `/?app=uesyn.studio.app`.
Studio itself does not change Home, Opens with or the Coding app. On a workspace or
session URL, replace the `app` query parameter and omit Coding-specific routes.

- **Workspace** shows each place's content above its sessions. Expand a session
  to see its own things. The header filter switches between **Sessions only**,
  **Content** (the default: kinds with views) and **All things** (also settings).
  The choice is saved in this browser. Explorer still lists files only.
- Select a Global or project thing to open a workspace tab, or use its **⋯ →
  Open in active session** to view it alongside Chat without moving it. Session
  things open inside their own session. On phones these panes open inline.
- Use **⋯** on Global or a project, or **⋯ → New thing…** on a session, to
  open the standard creation sheet. A thing's **⋯** offers Rename, Move,
  Share and Manage according to your access.
- Choose **New project…** above the workspace list or in the command menu to
  open the standard project form. Studio opens the new project after creation.
  Both entry points require project creation access at the list root.
- Use **+** on Global or a project to open Worktree Session with that location
  selected. Global requires **Use Local** before you can start. The button requires
  session creation access and stays visible when the row is collapsed, as does
  the project settings gear. **New session** reveals the list and focuses the
  **+** for the current project or Global, if available.
- Open **⋯** on a session, right-click it, or focus it and press Shift+F10
  or the Menu key. The menu targets that row without selecting it. Depending
  on permissions it offers Rename, Move, Share, Settings and Delete.
  Studio merges applicable `CodingRailRows` and `CodingRailActions` items by
  `order`, with built-ins first on ties and Delete always last.
  Plugin actions enforce their own permissions and confirmations.
  **Delete with worktree…** is the only delete action for active sessions.
  It defaults to deleting only the session and history. Removing the checkout
  and deleting a verified merged branch require separate explicit choices.
  Deletion requires Move permission.
- Open **Review** from the session bar (the checklist icon beside the folder on
  phones). Its tree and tabs are independent of Studio's regular workspace.
  Choose Working Tree (optionally including untracked files), Staged or a single
  commit. On phones use Files for the list and the layers button for open diffs.
- Select a session or an open tab to work in it. Middle-click or use × to close. Closing a tab does not
  archive or delete anything. Closing the last tab leaves an empty editor.
  Deleting the active session keeps its parent selected without activating another tab.
  Launching Studio at Home resumes the last accessible session when possible;
  explicit workspace links take precedence. Tabs store IDs, not conversation
  state. When a project opens with Studio, the list and saved tabs are scoped
  to that project. Unavailable or moved-out tabs are dropped; transient lookup
  errors do not delete tabs. Only the active session is mounted. Studio layouts are
  independent of Coding. Standard message drafts persist across switches; other
  unsaved state inside an unmounted plugin view may be lost.

## Phone navigation

Studio follows Pi Roam's viewport breakpoint in both orientations. Below
48rem it shows one view, not a grid or floating dialog.
The standard title bar keeps Pi Roam's account and notifications. Studio
contributes a session drawer button and a session title, without replacing
`TitleBarView`. On a host-managed phone bar the session controls move into
Studio's own row instead.

- **Workspace** opens the project and session drawer, including project settings
  and Global settings.
- **Workspace title** lists open tabs. Use ↑/↓ to reorder, × to close.

The second row belongs to the session. It uses Elanor tabs and icon
buttons with a 48px strip and 48px touch targets at default text size.
Navigation icons are 24px; secondary actions like pin and close are 20px.
The session picker, open tabs and launcher use Pi Roam's `RowSheet` and `ChoiceRow`. The project
and Filer drawer stays inside Studio so its two shortcuts remain accessible
while the drawer is open.

- **Filer** opens Explorer. **Off** removes
  this shortcut. Opening a file dismisses
  the drawer; navigating folders does not.
- **Chat** returns to the conversation without closing any views.
- **Pinned views** stay on the scrolling strip in pin order. An unpinned
  view appears in italics only while selected. Tap its pin or double-tap its
  title to pin it. On very narrow strips the pin is only in **Open tabs**;
  double-tap still works. Pinning keeps a file preview from being replaced.
  Tap × on a pinned or temporary tab to close the view directly.
- **Open tabs** counts all open views except Chat and the drawer. It lists
  pins first, then other views by recent use. Select, pin, unpin or close
  views here. Unpinning leaves a regular tab open; it never turns it back
  into a preview. Closing a view removes its shortcut. Pins are saved per
  session and do not rearrange desktop tabs.
- **Open a view** launches Chat, configured activity shortcuts, session things
  and **New…** where allowed. Hidden shortcuts are under **More views**.
  The Filer is not duplicated here. These controls use Studio's configured
  order and icons, not a fixed list of plugins.

Phone and desktop share the same open tabs. The phone remembers a separate
selection per session, so switching views doesn't unfold or select desktop
panels. Views assigned to Floating also open inline. Changing width doesn't
flatten the desktop layout. Plugins control whether hidden views stay mounted.

## Desktop layout and tools

- In a desktop browser the workspace tabs share the title row when space allows.
  Workspace tabs switch sessions and things; the tabs below them switch session views.
  Drag a workspace tab or focus it and press Alt+Shift+Left/Right to move it.
- Click the short mark in the middle of the left divider to hide Workspace
  and the Filer together. Hover or focus the mark to reveal the arrow.
  Click the mark at the edge to restore the sidebar. Drag elsewhere on the divider or focus
  the separator and use Left/Right to resize. Double-click or press Home to
  reset the width. Width, visibility and tab order survive reloads.
- On desktop, Workspace stays above the Filer. Each section scrolls separately.
  Drag their divider or focus it and use Up/Down. Double-click or Home
  resets the height. Click the lower title or its shortcut to fold it.
  The ratio is saved in this browser; folding is per session. An empty editor shows only Workspace.
- Open your account in the top bar and select **Studio** under
  **Your preferences**. **Filer** offers
  Explorer under Workspace, or **Off**. Use **Add tab** and × for Center,
  Upper right, Lower right, Bottom and Floating. A single-tab menu view can be assigned
  once; the arrow in the picker names the previous section. Adding a Center
  default opens its tab once per session, without taking focus. A closed tab stays closed
  if its plugin is disabled and later enabled again. Right, bottom and floating assignments
  specify where a view opens, not which views to launch. Changing the defaults
  never moves or closes existing tabs. Close an existing tab to let its new
  default (including Filer) take effect.
- All tabs in the editor, including Chat, can be dragged between groups or
  to a group's edge to split it. Chat cannot be closed. The **+** on a group
  opens a view there, lists available session things, and offers New… where
  allowed. Singletons already open are not duplicated. Files open as previews
  next to Chat or other open files. Double-click a preview tab to keep it.
- **Floating dialog** opens one tool at a time, without tabs or splits. Launch
  it from the activity bar or its plugin. Dismiss it with **×**, Escape or a
  click outside. Reopen it the same way you launched it. Views that request
  `keepMounted` (including Btw) retain their state while dismissed. Opening
  another dialog does not discard that state. A group's **+** can open a
  dismissed tool as a regular tab instead. On reload, dialogs start closed.
- The Terminal button sits at the top right, separate from the
  desktop activity bar. It reveals the existing view or opens it at its
  configured location (Bottom by default). Click again to fold a dedicated
  panel, switch to another tab in a shared group, or dismiss a dialog. In a
  shared split with no sibling tab it closes only the Terminal tab. None of
  these actions stops shell processes. On phones use the Views sheet.
- The right and bottom divider marks fold or restore **all** groups on that side of
  Chat, without opening or closing tabs or losing split sizes. A mark
  appears only while that side has tabs. Closing the last tab removes it.
  A single upper or lower group fills
  the right column; opening a view in the other group splits it.
- The activity bar opens individual tools. A shortcut reveals an existing tab
  where you left it, otherwise it uses the configured location or the plugin's
  placement. Click an active singleton again to close it.
- Expand **Activity bar** to reorder shortcuts with ↑/↓, hide them or
  use **View icons** to change icons across Studio. The first visible item comes first. Hiding a shortcut does
  not remove its native menu entry, change file links or close an open view.
- The status bar shows the project, current branch (or folder) and tab count.
  Click the branch to refresh. Studio reads Pi's VCS stack for the active
  session's main conversation on open or location change. The session list
  shows last-seen branches for sessions visited on this page, not live
  background queries. Hide these labels under **Your preferences → Studio**.

## Session actions

Studio uses Worktree Session's `uesyn.worktree-session.new-session` action and
`uesyn.worktree-session.delete-session` menu metadata via `CodingRailActions`.
Worktree Session exposes the same `delete-session-sheet` used in Coding through
`Components`. Studio keeps it mounted across row removal and returns to the
previous tab after a successful deletion.
No action falls back to built-in creation or deletion. `sessions.showBranches` remains a layout setting.

## Studio defaults

Set `kinds["uesyn.studio.defaults"].value` in the Pi's `pi.json` (see
the Home Manager `settings.nix` example). This is the value, not a whole file:

```json
{
  "sidebar": { "width": 260, "collapsed": false, "lowerHeight": 44 },
  "sessions": { "showBranches": true },
  "layout": {
    "filer": "uesyn.explorer.tree",
    "center": [],
    "right": [],
    "below": [],
    "bottom": ["pi.terminals.pane"],
    "floating": ["uesyn.btw.pane"]
  },
  "activityBar": { "order": ["uesyn.explorer.tree", "pi.terminals.pane"], "hidden": [] },
  "icons": { "uesyn.threads.inbox": "inbox" }
}
```

All fields are optional. Pi pushes each changed top-level group to Global
as a unit. Removing a group from the file leaves its last value in Global;
set it to `{}` to clear it. Run `pi-roam config check` to see the policy report.

- `sidebar.width` is 192–520 pixels, further limited by the viewport;
  `lowerHeight` is 20–80 percent of the sidebar. `sessions.showBranches` only affects the list.
- Layout uses singleton menu view IDs. `"filer": null` (or `""`) disables
  the Filer. Only `uesyn.explorer.tree` enables it explicitly. With no setting,
  Explorer appears under Sessions unless assigned elsewhere. Btw opens floating.
  `right` and `below` are upper and lower right. Empty arrays clear assignments; Terminals is the
  automatic bottom tab unless assigned elsewhere. A repeated view goes to the first of Filer, Center,
  Upper right, Lower right, Bottom and Floating. Per-conversation views like Subagents
  open on demand, not as defaults.
- With no shortcut settings Studio puts Explorer first, followed by Terminals on phones.
  Open [Review](../changes/README.md) from the top right, independently of the activity bar.
  Studio hides the stock Files and Changes menu items and shortcuts. Plugins can still open
  Changes and addressed Files panes. Browsing the current conversation root reveals Explorer
  when available; other directories and conversations use Files to preserve their location.
- Activity bar lists unranked tools after `order`. `hidden` wins even for a
  ranked tool. Reordering skips unavailable plugins without moving their slots.
  `icons` maps view IDs to these icon IDs, independently
  of shortcut visibility:

  - `folder`, `branch`, `chat`, `columns`, `inbox`, `forum`, `notifications`, `search`, `apps`
  - `terminal`, `code`, `difference`, `merge`, `policy`, `edit-square`, `account-tree`, `history`
  - `smart-toy`, `group`, `lan`, `task-alt`, `view-agenda`, `bolt`, `calendar-month`, `schedule`, `plug-connect`, `build`
  - `neurology`, `compress`, `menu-book`, `description`, `draw`, `image`, `public`, `mic`, `palette`, `sports-esports`
  - `computer`, `layers`, `key`, `lock`, `monitoring`, `speed`, `payments`, `memory`, `steps`

  **View icons → Default** inherits the configured icon
  for that view; **Original icon** uses the plugin's own icon instead.
- Pi Roam stores layout assignments, shortcuts, icons and branch labels per person
  (`uesyn.studio.preferences`), shared across browsers. Older browser-only choices
  for these settings are ignored, not imported. Sidebar width, collapse and divider
  position stay local to the device. Personal choices override Global, then Studio falls back to
  built-in defaults. Layout overrides apply per zone (including empty lists).
  Personal assignments win over conflicting Global placements. Icons override per view.
  **Your preferences → Studio → Reset Studio preferences** clears the shared overrides
  and this browser’s sidebar settings, not
  session tabs, splits, or folds. The usual Center opening rule still applies.

## Hosting and persistence

`frame.tsx` composes the public Transcript, Composer, session commands,
subagent bar, presence and sharing components. Readers without Send have no
composer. Agent requests open in the background; selecting the corresponding
tab brings the view forward. Settings opens the standard Settings face.

`panels.ts` applies public `PaneLayout` edits and stores the `PaneNode`, view
routes, selection and folds together per person, device and session. Layouts
with old floating groups or retired navigation panes reset instead of being migrated. Studio
keeps its existing view preferences, but does not read or modify Coding's
private layout. Older splits made inside Coding's `SessionFrame` stay there.
`views.tsx` resolves registered side entries and authorized `HostedView`s.
Studio keeps its own scroll containers for views requesting `keepMounted`
across folds. It does not inspect Pi Roam's DOM or automate its menus.
A plugin relying on Coding's `useSessionTabs()` should handle its absence in
other apps. The browser address identifies the session, not the active pane;
use Coding for Coding-specific deep links.

An owner can choose Studio under
**Preferences → This Pi → Start app** to make it the default at `/`.

## Tests

From the suite root, install development dependencies with `npm install`, then run
`npm run typecheck`. Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` before
`npm test`. Browser tests stage Studio and its six required plugins outside
`node_modules` so Pi Roam resolves the host API, not the local development copy.

## Activity and review icon credits

Studio uses Pi Roam’s web icons and embeds eleven unchanged Google Material Symbols
Outlined paths from `@earendil-works/elanor-icons-react` 0.1.0 in its own React
components. See [NOTICE](NOTICE) for attribution, [LICENSE](LICENSE) for the
Apache 2.0 terms and [provenance.json](provenance.json) for the upstream revision
and design axes. Keep these three files with the plugin when redistributing it.
