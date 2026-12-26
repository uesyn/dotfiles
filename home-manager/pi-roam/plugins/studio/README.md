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
- Select a session or an open tab to work in it. Middle-click or use × to close. Closing a tab does not
  archive or delete anything. Closing the last tab leaves an empty editor.
  Launching Studio at Home resumes the last accessible session when possible;
  explicit workspace links take precedence. Tabs store IDs, not conversation
  state. When a project opens with Studio, the list and saved tabs are scoped
  to that project. Unavailable or moved-out tabs are dropped; transient lookup
  errors do not delete tabs. Only the active SessionFrame is mounted. Native pane layouts are
  shared with Coding. Standard message drafts persist across switches; other
  unsaved state inside an unmounted plugin view may be lost.

## Layout and tools

- In a desktop browser the session tabs share the title row when space allows.
  The native session header and pane tabs remain part of `SessionFrame`.
  Drag a session tab or focus it and press Alt+Shift+Left/Right to move it.
- Use the speech bubbles to toggle the session list. Drag its edge or focus
  the separator and use Left/Right to resize. Double-click or press Home to
  reset the width. Width, visibility and tab order survive reloads. On a phone
  the toolbar runs across the top; tap outside the list to dismiss it.
- The desktop buttons toggle the session list, the splits below Chat and
  the splits to its right. Folding keeps the native tabs mounted, including
  the selected tab and divider sizes. With no split, the default views are
  Terminals and Files. If the default view already lives elsewhere, the
  corresponding button is disabled until you move or close that tab.
  Selecting a hidden view from the activity bar reveals its panel again.
  Desktop folds are saved per person and session in this browser, separately
  from Coding's layout. Opening a hidden view takes precedence over a fold.
- The activity bar operates on individual tools. A shortcut focuses an open
  view; press it again while focused to close. Only uniquely identifiable
  single-view entries toggle. Without a tab model (e.g. no composer),
  shortcuts can still open views.
- Use the chevron to pin a preferred tool, reorder, hide or change icons.
  Moving a tool manually unpins the preferred tool. Hiding a shortcut does
  not remove its native menu entry, change file links or close an open view.
- The status bar shows the project, current branch (or folder) and tab count.
  Click the branch to refresh. Studio reads Pi's VCS stack for the active
  session's main conversation on open or location change. The session list
  shows last-seen branches for sessions visited on this page, not live
  background queries. Hide these labels under **Customize tools**.

`panels.ts` is a compatibility adapter for Pi Roam 1.12: `SessionTabs`
exposes no split tree. Within `tabs.area` it reads the public tab marks and
assumes alternating split cells and ARIA separators. When other views exist,
`side.open` can place Files in the bottom group. To create a right split,
Studio instead uses Chat's native `data-coding-add` trigger and the Files
item (`data-coding-add-item`) in its `aria-controls` popup. If that markup
changes, Studio won't retry in an arbitrary group. Without `SessionTabs`,
only the standard open action is available and placement isn't guaranteed.
CSS hiding doesn't suspend background work or change native visibility.

Studio does not require other local plugins. The optional `local.studio-start`
integration manages the Start app separately for the default Pi.

## Tests

Install development dependencies with `npm install --ignore-scripts`, then run
`npm run typecheck`. Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` before
`npm test`. Set `STUDIO_WORKTREES` to a Worktrees plugin directory to also run
the optional integration test. Set `STUDIO_START` to the adjacent `studio-start` directory as well to
verify managed Home navigation without an app query.
