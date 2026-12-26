# Session Dock

`local.session-dock` adds a shortcut bar above the Coding session, a tabbed dock
on its right and one below Chat. Both start folded. Press a tab or its shortcut
to open it; press the selected one again to fold. Drag the separator or use its
arrow keys to resize. Double-click it to reset. The browser remembers sizes,
and the selected tabs and fold states per session. Tabs mount on first use and
stay mounted when folded or switched, preserving state such as unfinished comments.

The native + menu and links still open regular panes. A view with a native tab
is omitted from its dock until that tab closes. Its shortcut uses the native
opener instead. Narrow screens use native panes only. Missing views are skipped.

## Home Manager

The defaults below are read from `settings.json`. Order each dock's tabs using
`items`; move any of these four views between docks by listing it once across
both enabled docks. `[]` omits that dock. Width (25–65) and height (16–70) are
percentages of the session frame. Changing a default does not replace a saved
size; double-click the separator to apply it.

```nix
dotfiles.pi-roam.session-dock = {
  enable = true;
  right = {
    enable = true;
    items = [ "local.threads.changes" "pi.files.pane" "pi.vcs.changes" ];
    defaultWidth = 42;
  };
  bottom = {
    enable = true;
    items = [ "pi.terminals.pane" ];
    defaultHeight = 32;
  };
  shortcuts = {
    enable = true;
    showOnMobile = true;
    showIcons = true;
    showLabels = false;
    defaultIcons = {};
    items = null;
  };
};
```

For example, to move Changes next to Terminal and customize the shortcut bar:

```nix
dotfiles.pi-roam.session-dock = {
  right.items = [ "local.threads.changes" "pi.files.pane" ];
  bottom.items = [ "pi.terminals.pane" "pi.vcs.changes" ];
  shortcuts = {
    defaultIcons."local.threads.changes" = "🧵";
    items = [
      { part = "local.threads.changes"; }
      { part = "pi.files.pane"; icon = "📁"; }
      { part = "pi.terminals.pane"; }
    ];
  };
};
```

Shortcut `items = null` lists all menu views in registry order, including those
not docked. `[]` hides the bar. A per-item icon wins over `defaultIcons`, then
`icons.ts` (💬 for Threads), then the view icon. A null default restores the
native icon. The native opener chooses its own group, unlike a group's + menu.
Steps needs a specific run, so open it from the transcript rather than a dock.

## Integration and tests

Session Dock replaces SessionCommands and forwards registered side commands.
It depends on Coding's frame, inline-size container and native tab attributes.
Check these on upgrades. No Pi Roam patch is needed. For migration see
`home-manager/pi-roam/README.md`.

From this directory run `npm install --ignore-scripts`, `npm run typecheck`
and `npm test`. The browser tests require `CHROMIUM_BIN` and the neighboring
Threads plugin with prepared PDF assets:

```sh
PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test tests/*.mjs
```
