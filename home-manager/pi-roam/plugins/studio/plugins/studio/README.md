# Studio

A session-oriented app for Pi Roam 1.12. Install this directory on its own or use Studio Suite (not both),
select **Studio** from the app switcher, or open `/?app=local.studio.app`.
Studio itself does not change Home, Opens with or the Coding app. On a workspace or
session URL, replace the `app` query parameter and omit Coding-specific routes.

- Use **+** on a project row to create a session. Both **+** and the settings
  gear stay visible when the project is collapsed. Global has its
  own **+**. The button requires session creation access. The ordinary action
  uses session defaults; the first message names the session. Studio never
  mounts a pre-session composer. In Studio the standard **New session** command reveals the list and focuses
  the current place's **+** if available. It does not create a session or change apps.
- The bottom-left gear opens Pi Roam’s **Global settings**. Open **Studio defaults**
  to choose project session creation and live session deletion independently.
  Admins can change these shared settings for everyone. Resetting the personal
  layout leaves them unchanged.
  With Worktree Session and the Studio Worktree Session adapter, choose **New session with
  worktree…** for project creation.
  Global's own **+** always creates an ordinary session.
- The gear on a project row opens its standard **Project settings**. Choose
  **New here → Studio session defaults** the first time, then open **Studio session defaults**
  directly to change either operation. **Inherit Global** follows later Global changes; **Standard** always
  uses Studio's built-in operation. Changing one does not copy the other. Only
  project admins can save overrides. Earlier device-specific creation choices
  are not imported into shared settings.
- Open **⋯** on a session, right-click it, or focus it and press Shift+F10
  or the Menu key. The menu targets that row without selecting it. Depending
  on permissions it offers Rename, Move, Share, Settings, Archive and Delete.
  Studio merges applicable `CodingRailRows` and `CodingRailActions` items by
  `order`, with built-ins first on ties and Archive and Delete always last.
  Plugin actions enforce their own permissions and confirmations.
  Switch from **Active** to **Archive** above the list to find archived sessions
  by session or project name. The archive count shows loaded sessions; a +
  means there are older entries to load. Searching automatically loads
  older pages until the archive is exhausted or loading fails. Press Esc to clear the search.
  **Restore** returns a session to its original place without leaving Archive.
  Archived rows also have a **⋯** menu. Only people with Move permission
  there see Restore and Delete. **Restore session…** in the command menu also
  restores and opens the session. Coding rail actions (including Worktree Session
  deletion) are never evaluated for archived sessions.
  To opt in, contribute to Studio's `ArchiveActions` web registry
  (`local.studio.archive-actions`, version 1). Its `ArchiveAction` entries use
  the same fields as `RailAction`, but `appliesTo` and `run` receive the original
  `ArchivedRow`, including `parent` and `archivedAt`. See `tests/fixtures/actions/web.ts`.
  **Delete session…** asks for confirmation and permanently removes the session
  and its contents for everyone, not the Git checkout or branch. The optional
  **Delete with worktree…** opens a separate confirmation dialog.
  When chosen as the deletion method, it moves to the final destructive slot
  instead of the built-in item. This only affects active session rows, not the
  command menu, archived rows, or other apps. A missing or inapplicable choice
  disables the operation until you select an available method or Standard.
- Select a session or an open tab to work in it. Middle-click or use × to close. Closing a tab does not
  archive or delete anything. Closing the last tab leaves an empty editor.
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

- **Sessions** opens the project and session drawer, including Archive,
  project settings, **Customize layout** and Global settings.
- **Session title** lists open sessions. Use ↑/↓ to reorder, × to close.

The second row belongs to the session. It uses Elanor tabs and icon
buttons with the same height tokens as Coding. The session picker, open
tabs and launcher use Pi Roam's `RowSheet` and `ChoiceRow`. The project
and Filer drawer stays inside Studio so its two shortcuts remain accessible
while the drawer is open.

- **Filer** opens the configured drawer (Explorer when available, otherwise Files). **Off** removes
  this shortcut. Files shows one folder at a time. Opening a file dismisses
  the drawer; navigating folders does not.
- **Chat** returns to the conversation without closing any views.
- **Pinned views** stay on the scrolling strip in pin order. An unpinned
  view appears in italics only while selected. Tap its pin or double-tap its
  title to pin it. This also keeps a file preview from being replaced.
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

- In a desktop browser the session tabs share the title row when space allows.
  Session tabs switch workspaces; the tabs below them switch views.
  Drag a session tab or focus it and press Alt+Shift+Left/Right to move it.
- Use the speech bubbles to toggle the session list. Drag its edge or focus
  the separator and use Left/Right to resize. Double-click or press Home to
  reset the width. Width, visibility and tab order survive reloads.
- On desktop, Sessions stays above the Filer. Each section scrolls separately.
  Drag their divider or focus it and use Up/Down. Double-click or Home
  resets the height. Click the lower title or its shortcut to fold it.
  The ratio is saved in this browser; folding is per session. An empty editor shows only Sessions.
- Open **Customize layout** from the activity bar chevron. **Filer** chooses
  one view under Sessions, or **Off**. Use **Add tab** and × for Center,
  Upper right, Lower right, Bottom and Floating. A single-tab menu view can be assigned
  once; the arrow in the picker names the previous section. Adding a Center
  default opens its tab once per session, without taking focus. Right, bottom and floating assignments
  specify where a view opens, not which views to launch. Changing the defaults
  never moves or closes existing tabs. Close an existing tab to let its new
  default (including Filer) take effect.
- All tabs in the editor, including Chat, can be dragged between groups or
  to a group's edge to split it. Chat cannot be closed. The **+** on a group
  opens a view there, lists available session things, and offers New… where
  allowed. Singletons already open are not duplicated. Files open as previews
  next to Chat or other open files. Double-click a preview tab to keep it.
- **Floating panel** opens a separate tab group over the workspace.
  Assign a view in Customize layout, then launch it from the activity
  bar or its plugin. Use **+** inside the panel to add more tabs. Escape, the
  down arrow or a backdrop click hides the panel without closing its tabs.
  Restore it with the toolbar button, **Toggle floating panel** command or a
  view's launcher. Closing the last tab removes the panel. Tabs and splits are
  restored hidden on reload; unsaved view state is not persisted. Dragging
  works within each layout, not between the floating and main layouts.
- The right and bottom buttons fold or restore **all** groups on that side of
  Chat, without opening or closing tabs or losing split sizes. A button is
  disabled until a tab opens on that side. Closing the last tab removes the
  region and disables its button again. A single upper or lower group fills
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
  background queries. Hide these labels under **Customize layout**.

## Session providers

Studio serves `local.studio.session-providers` (web registry, version 2).
See `session-providers.tsx` for the contract and
[`../studio-worktree-session/web.ts`](../studio-worktree-session/web.ts) for a standalone
adapter. A plugin can name its own or another plugin's `CodingRailActions`.
Declare a unique provider `id`, translated `title`, optional `icon`, and either
or both of `create` (one project action ID) and `delete` (one live session
action ID). Register separate providers for additional methods. Adapters should require Studio and the plugin they integrate.
No Studio runtime import or modification of the action owner is needed.

Only install trusted adapters: the declaration classifies an action, not its
implementation. Never assign the same action to both operations; Studio excludes
ambiguous actions. `appliesTo` must check the target row. The action must enforce
permissions and deletion must ask for confirmation. A provider must not depend
on the menu staying mounted. Parameterless `links.open` destinations on creation
stay in Studio. A normal rail action alone never becomes a selectable method.

### Shared session defaults

Global session methods live under `local.studio.defaults.value.sessions`.
Project overrides use `local.studio.project-defaults` in the project. To configure Global with Home Manager:

```nix
dotfiles.pi-roam.settings.kinds."local.studio.defaults".value.sessions = {
  showBranches = true;
  createAction = "local.worktree-session.new-session";
  deleteAction = "local.worktree-session.delete-session";
};
```

Both methods are optional rail action IDs, not provider IDs. Use `""` for
Standard. A `null` field inherits Global at a project and means Standard at
Global. UI changes patch one method at a time. Policy replaces the entire
`sessions` group on change, so include all desired fields when editing it.

## Studio defaults

Set `kinds["local.studio.defaults"].value` in the Pi's `pi.json` (see
the Home Manager `settings.nix` example). This is the value, not a whole file:

```json
{
  "sidebar": { "width": 260, "collapsed": false, "lowerHeight": 44 },
  "sessions": { "showBranches": true },
  "layout": {
    "filer": "pi.files.pane",
    "center": [],
    "right": ["pi.vcs.changes"],
    "below": [],
    "bottom": ["pi.terminals.pane"],
    "floating": ["local.btw.pane"]
  },
  "activityBar": { "order": ["pi.files.pane", "pi.vcs.changes"], "hidden": [] },
  "icons": { "pi.vcs.changes": "branch" }
}
```

All fields are optional. Pi pushes each changed top-level group to Global
as a unit. Removing a group from the file leaves its last value in Global;
set it to `{}` to clear it. Run `pi-roam config check` to see the policy report.

- `sidebar.width` is 192–520 pixels, further limited by the viewport;
  `lowerHeight` is 20–80 percent of the sidebar. `sessions.showBranches` only affects the list.
- Layout uses singleton menu view IDs. `"filer": null` (or `""`) disables
  the Filer. With no Filer setting Studio prefers Explorer, then Files, skipping
  views assigned elsewhere. Review changes is preferred at upper right and Btw
  opens floating when their zones are unconfigured and the views are available.
  These suggestions follow plugin availability and never rewrite saved choices.
  An explicit unavailable Filer remains reserved until restored or reassigned.
  `right` and `below` are upper and lower right. Empty arrays preserve
  automatic suggestions. A repeated view goes to the first of Filer, Center,
  Upper right, Lower right, Bottom and Floating. Per-conversation views like Subagents
  open on demand, not as defaults.
- With no shortcut settings Studio puts the preferred file and review tools
  and Terminals first when using Workbench. Duplicate stock shortcuts are
  hidden, not disabled. Customize layout can show them again.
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

## Upgrading from v1 or v2

Before upgrading, stop Pi and copy its entire data directory. Studio migrates
`local.studio.preferences` to v3 on access. Existing layout and branch settings
are preserved. Older code cannot open newer stores. Do not just switch back
to v1: repair forward, or stop Pi and restore the full pre-upgrade copy with
the old code. Restoring discards changes made after that copy.

A failed migration may leave the defaults store broken even when Apply reports
no failed plugins. Check server activation errors. Studio can display a fallback
layout without defaults, but disables inherited creation and deletion. To open
Coding directly, use `?app=pi.coding.app` on the session URL.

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

From the suite root, install development dependencies with `npm install`, then run
`npm run typecheck`. Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` before
`npm test`. Set `STUDIO_WORKTREE_SESSION` to a Worktree Session plugin directory to also run
the optional integration test with the sibling Studio Worktree Session adapter. Browser tests stage the Studio sources outside
`node_modules` so Pi Roam resolves the host API, not the local development copy.
To test the Threads shortcut with the bottom panel open and folded, set
`STUDIO_THREADS` to the prepared standalone Review Workbench build root (not its `threads/`
subdirectory). This loads all four plugins including the generated PDF assets.

To test migration, injected failure, forward repair and v1 backup restoration,
set the browser test variables above and run from this directory with a
pre-provider Studio revision (here `0d6fb3d`). The test copies both versions into
temporary folders and calls only the isolated test server's apply API.

```sh
(
  set -eu
  old=$(mktemp -d)
  trap 'rm -rf "$old"' EXIT
  git archive 0d6fb3d:home-manager/pi-roam/plugins/studio | tar -x -C "$old"
  STUDIO_UPGRADE_FROM="$old" node --import @earendil-works/pi-roam/v1/testing/register --test tests/upgrade.mjs
)
```

To test v2 → v3 separately, use a v2 checkout (no browser required). This
checks the stored layout and session actions with `pi.json` removed, reads the
new settings through the v1 and v2 contracts, and restarts the isolated server.

```sh
(
  set -eu
  old=$(mktemp -d)
  trap 'rm -rf "$old"' EXIT
  git archive 1dbd677:home-manager/pi-roam/plugins/studio | tar -x -C "$old"
  STUDIO_UPGRADE_FROM_V2="$old" node --import @earendil-works/pi-roam/v1/testing/register --test tests/upgrade.mjs
)
```
