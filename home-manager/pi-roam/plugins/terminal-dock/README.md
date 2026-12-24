# Terminal Dock

`local.terminal-dock` adds a resizable terminal below the desktop coding session
pane grid. Drag the handle or use the up/down arrow keys to resize; double-click
it to reset the height. The dock starts folded and remembers the Terminal
button’s open/closed state per session. On narrow screens,
the normal terminal side pane remains available instead. When the native side
pane is open, the dock is hidden to avoid displaying two copies.

The plugin replaces the session commands component and forwards registered side
pane commands. It depends on Pi Roam's coding, transcript and terminal plugins;
changes to their components or session layout may require an update. Home Manager
installs this plugin in the shared Pi Roam plugin root; see
`home-manager/pi-roam/README.md` for switching and migration guidance.
