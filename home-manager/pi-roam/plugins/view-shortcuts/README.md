# View Shortcuts

`local.view-shortcuts` adds a right-aligned, horizontally scrollable row above
desktop and mobile session tabs. It lists menu-enabled side parts, not session things or
New…. Open views stay available. Buttons use the same translated titles and
icons as the menu. Each button's `data-view-shortcut` is its part ID.

Home Manager installs it with Pi Roam. Defaults: `enable = true`,
`showOnMobile = true`, `showIcons = true`, `showLabels = false`, `items = null` (all menu views).
Each view supplies its native icon, including new plugins. Threads uses 💬
because `local.threads.changes` and `pi.vcs.changes` share a native icon.

On mobile, buttons have a minimum 44px touch target and open views in the
native single-panel layout. To keep the bar on desktop only, set
`dotfiles.pi-roam.view-shortcuts.showOnMobile = false;` in Home Manager.

Set defaults without replacing the automatic list or changing its order:

```nix
dotfiles.pi-roam.view-shortcuts.defaultIcons = {
  "pi.files.pane" = "📁";
  "local.threads.changes" = "🧵";
  "example.plugin.pane" = "★";
};
```

Priority: `items[].icon` → `defaultIcons` → `builtInIcons` in `icons.ts`
→ native menu icon. Set a `defaultIcons` value to `null` to restore the
native icon. Add shared defaults for popular plugins to `builtInIcons` by
part ID; there is no plugin dependency or installation check.

To show labels as well and limit the list to selected views in this order:

```nix
dotfiles.pi-roam.view-shortcuts = {
  showLabels = true;
  items = [
    { part = "pi.files.pane"; icon = "📁"; }
    { part = "pi.vcs.changes"; }
    { part = "pi.terminals.pane"; }
  ];
};
```

Missing parts are skipped. An empty list renders no bar. The source
`settings.json` supplies defaults for both Home Manager and standalone use.
Home Manager installs a copy containing the resolved options.

No Coding patch or component replacement. In Pi Roam 1.11 both SessionCommands
and local.terminal-dock mount side command components directly in the session
frame. This is not a supported toolbar slot: the commands API expects no visible
output. The bar uses an open-only side part to mount there without a menu item
and CSS order to sit above the grid. Check this layout when upgrading Pi Roam.
`useSessionSide().open` uses the area's normal placement, not the group-specific
`+` action. For example, opening Terminals then Files from the bar can put
Files in the lower panel as another tab. To open Files on the right in this
case, use Chat’s +. The public opener does not accept a source group.

For source tests, install development dependencies with `npm install --ignore-scripts`
in this directory, then run `npm run typecheck` and `npm test`. With Chromium
available via `CHROMIUM_BIN`, run the browser test against stock Pi Roam:

```sh
PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test tests/browser.mjs
```
