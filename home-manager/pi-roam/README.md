# Pi Roam

The `uesyn.` plugins use fresh storage. Back up before replacing old versions.
See the [Studio Suite upgrade notes](plugins/studio/README.md#installation).
Register any existing machines again; old environment IDs are not reused.
See [Plugin responsibilities and dependencies](plugins/README.md) for required
plugins, optional integrations and ownership of shared features.

`pi-src` tracks `earendil-works/pi`'s `main` branch at the commit in
`flake.lock`. `unwrapped.nix` runs the upstream local release build for Roam
and its workspace dependencies (including the TypeScript pi-env client).
Nix fetches third-party packages from the upstream npm lock and the model
catalog from its upstream hash. The release install is offline and runs no
npm dependency lifecycle scripts. `package.nix` wraps it with Node.js 27
and keeps npm next to Node for plugin installs.

Only the pi-env **daemons** come from the independently pinned npm release
in `pi-env-daemons.nix`. All eight local and remote binaries are preserved.
Upstream checks their presence and execute bits, not that their versions
match Roam. Main can change the protocol before a daemon release. The
wrapped build checks CLI startup, npm discovery and a local handshake, not
all operations or remote deployment. Test the machines you use before switching.

```sh
nix build .#pi-roam
# Update Roam and the TypeScript client, not the daemon pin:
nix flake update pi-src
nix build .#pi-roam
```

To update the daemons, change `version` and `hash` in `pi-env-daemons.nix`
(the hash is the npm tarball's `dist.integrity`). Rebuild `.#pi-roam` to
recheck the combination. `.#pi-env-daemons` exposes the binary directory;
`.#pi-roam-unwrapped` exposes the production `node_modules` tree.

Home Manager installs Roam by default; set `dotfiles.pi-roam.enable = false;`
to disable it. The Pi coding agent and its configuration are separate. Stop
Pi before switching, then run
`home-manager switch --flake . --impure -b backup --show-trace`.

## Global MCP servers

Home Manager writes `dotfiles.pi-roam.mcp.servers` to the default Pi's
`~/.config/pi/server/default/mcp.json`. Declare additional servers there,
not in the per-session file. Do not put secrets in these options.

Set `dotfiles.pi-roam.github-mcp.hosts` to a list of bare hostnames in
private Home Manager configuration. Each distinct host gets one read-only
GitHub MCP server. The default list is empty, including for public GitHub.
Git's `programs.gh.gitCredentialHelper.hosts` neither adds nor removes MCP
servers. Hostnames are visible in the Nix store. To keep the list but disable
all GitHub MCP servers, set `dotfiles.pi-roam.github-mcp.enable = false;`.

Sign in separately with `gh auth login --hostname "$host"` for each host.
The Pi service needs access to the same CLI config and unlocked keyring.
On startup each wrapper reads its host's stored token, ignoring token
environment overrides. Reconnect after changing accounts. All sessions with
access to the global server use that account; `readOnly` filters MCP tools,
not the underlying token's permissions.

## Declarative defaults and UI edits

`settings.nix` sets `dotfiles.pi-roam.settings`. Home Manager generates the
**default Pi**'s read-only `~/.config/pi/server/default/pi.json` from it. Do not
put credentials or other private data in the Nix store. Keep an existing manual
file backed up and migrate its entries before switching. Plugins in the shared
root are available to every Pi; this file does not configure other named Pis.

Use `kinds."<kind>".value` for a seeded kind that supports device policy. Leave
`lock` unset. Pi Roam pushes each changed field to Global once, not on every
switch or restart. Edits in Settings survive until the same field changes in
the file. Removing a field forgets its push record, not its saved value; adding
it again pushes it again. A project override is a separate copy. Other file
keys (e.g. `plugins.off`) need not follow these rules.

The first switch sets new sessions to private (`shared = false`). Existing
sessions are unchanged. After switching and starting the server run
`pi-roam config check` and inspect This Pi → Policy.

## Gondolin machine plugin

`plugins/gondolin-machine/` contains the experimental Pi Roam machine plugin;
it is separate from the Pi coding agent's Gondolin sandbox. When Pi Roam is
enabled, Home Manager places the Nix-built plugin in the shared Pi Roam plugin
root, which applies to every Pi on the device. Pi Roam manages each machine's
settings and lifecycle. Networking is enabled with HTTP(S) egress denied by
default, and no host mounts are configured. The plugin is not a production
security boundary. See the plugin's README for limitations.

Stop VMs and Pi Roam before switching. If a Pi already has a source for
`uesyn.gondolin-machine`, remove that source through Pi Roam before switching to this
copy; verify its data is backed up and the expected plugin is loaded before
starting VMs. The source switch and preservation of existing machines still
need verification. Disabling Pi Roam removes the shared plugin link, not Pi
Roam's saved machine settings.

The source tests use `npm install --ignore-scripts` in the plugin directory,
then `npm run check` and `npm test`. The Nix-built plugin and shared-root link
still require end-to-end verification with the installed Pi Roam package and a
separate session worker. A source-tree shared-root symlink test alone does not
validate the Nix Store layout or native Gondolin helper execution.

## ちょっと質問 plugin

`plugins/studio/plugins/btw/` provides `uesyn.btw`, installed in the shared plugin root when
Pi Roam is enabled. See its README for usage, model costs, and read-access
limitations. Stop Pi Roam before switching. If a Pi already has a source or
Pi-specific copy of `uesyn.btw`, remove it before switching: a Pi-specific copy
takes precedence over the shared one. Verify the loaded copy after switching;
the shared-root installation has not yet been verified end-to-end.

## Studio app

Home Manager installs [Studio](plugins/studio/plugins/studio/README.md) (`uesyn.studio`)
as part of Studio Suite without changing the Start app. Use the Pi Roam **Plugins**
page to manage individual plugins. Studio requires Explorer, Review, Viewers,
Threads, Btw and Worktree Session. Studio uses Worktree Session for both the project **+** and session deletion.
Neither operation needs Global or project method settings. To use Studio at `/`, an owner can select **Preferences → This Pi
→ Start app → Studio** for everyone on this Pi. Explicit `?app=` links and
workspace **Opens with** settings remain independent. Removing automatic
management does not reset a previously saved choice.

Session Dock has been retired. Remove any `dotfiles.pi-roam.session-dock`
or `dotfiles.pi-roam.view-shortcuts` declarations before switching. Stop Pi
Roam first. Home Manager drops the managed link and policy; remove separately
installed copies yourself. Coding uses its own native panes and commands.
`settings.nix` declares [Studio defaults](plugins/studio/plugins/studio/README.md#studio-defaults)
under `kinds."uesyn.studio.defaults".value`. Use
**Customize layout → Reset Studio preferences** to drop personal overrides.
Worktree Session contributes project actions instead of replacing `StartComposer`.

### Location Picker

[Location Picker](plugins/location-picker/README.md) is installed separately from Studio.
It adds **Select in file browser…** to the location menu in standard project forms
and other users of the public Sessions picker. Disable `uesyn.location-picker`
to restore the stock picker without changing Studio.

### Studio Suite distribution

`nix build .#pi-roam-studio` assembles [Studio Suite](plugins/studio/README.md).
The result is one
ready-to-load repository, not a meta-plugin. Its `chord.plugins` names seven
separate directories. Home Manager sets this workstation's panel sizes and Session info placement;
these are not shipped as part of the suite. The GitHub and machine plugins are
separate installations.

```sh
suite=$(nix build .#pi-roam-studio --no-link --print-out-paths)
npm pack "$suite" --offline --ignore-scripts
```

Home Manager installs the suite at `~/.config/pi/plugins/studio-suite`. Before
migrating from separate installations, stop Pi Roam and back up its data.
Remove any obsolete `studio.suite`, `studio.enable`, `review-workbench.enable`
or `notifications.enable` options under `dotfiles.pi-roam`. Home Manager replaces
the four old managed links on switch. Remove any manually installed duplicates
and check plugin permissions after restarting. Do not install the archive alongside
the managed suite.

For isolated Chromium checks, export `STUDIO_SUITE` as the absolute path to the
build result or the extracted archive. With the usual browser test setup run
`plugins/studio/tests/integration.mjs` from the suite root (test name `Studio Suite`) and
`plugins/viewers/tests/workflow.mjs` (test name `review: studio`).

## Review plugins

Studio Suite includes the [Review Workbench](plugins/studio/docs/review.md) plugins: Explorer, Review, Viewers
and Threads.

## Threads plugin

`plugins/studio/plugins/threads/` provides `uesyn.threads` in the shared plugin root
by default. See its README for usage, dependencies, data handling
and limitations. Stop Pi Roam before switching. If a Pi already has a source
or Pi-specific copy of `local.code-threads` or `uesyn.threads`, back up its
data and remove that source or copy before switching. Threads uses new tables,
transcript entries and tool switches. Review permissions after switching.
Removing the plugin link does not delete saved thread data.

## Worktree sessions

Home Manager installs [uesyn.worktree-session](plugins/studio/plugins/worktree-session/README.md) without
patching Coding or Sessions. In the project menu select
**New session with worktree…**, then choose a project, machine and
folder. **New worktree** creates a branch and checkout from HEAD or a local
branch; **Local** uses the selected folder. **Start session** (Cmd/Ctrl+Enter)
opens an empty session without sending a prompt.

Standard **Archive** and **Delete…** never remove a checkout or branch.
For a combined operation, use the session's `⋯` → **Delete with worktree…**
or the trash button under **Archive** in Studio. Git cleanup is opt-in and
blocked if another session or visible archive uses the folder. For an active
session, removing the checkout discards uncommitted and ignored files. For
an archived session, such files block checkout removal instead.
Branch deletion is a separate opt-in for verified merged branches. See the [safety limits](plugins/studio/plugins/worktree-session/README.md#delete-a-session-with-its-worktree).

Old `.pi-…` folders are neither migrated nor removed. Use `git worktree list`
to find them and the normal Change location command to keep using them.
Review old checkouts by hand. The plugin manages only its own project path
layout, not legacy receipts. Read the plugin README for removal limits.

Run the tests from the repository root with Git identity configured. To
include the browser test, set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN`.

```sh
(
  set -eu
  deps=$(nix build .#pi-roam-unwrapped --no-link --print-out-paths)
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  ln -s "$deps/node_modules" "$tmp/node_modules"
  cp -r home-manager/pi-roam/plugins/studio/plugins/worktree-session "$tmp/"
  cd "$tmp/worktree-session"
  node --import @earendil-works/pi-roam/v1/testing/register --test test/*.test.ts
)
```
