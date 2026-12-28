# Pi Roam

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
`gondolin.machine`, remove that source through Pi Roam before switching to this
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

`plugins/studio/plugins/btw/` provides `local.btw`, installed in the shared plugin root when
Pi Roam is enabled. See its README for usage, model costs, and read-access
limitations. Stop Pi Roam before switching. If a Pi already has a source or
Pi-specific copy of `local.btw`, remove it before switching: a Pi-specific copy
takes precedence over the shared one. Verify the loaded copy after switching;
the shared-root installation has not yet been verified end-to-end.

## Studio app

Home Manager installs [Studio](plugins/studio/plugins/studio/README.md) (`local.studio`)
without changing the Start app. Set `dotfiles.pi-roam.studio.enable = false;`
to omit Studio and its [Worktree Session adapter](plugins/studio/plugins/studio-worktree-session/web.ts).
The adapter makes Worktree Session available under **Global settings → Studio defaults**
for project creation and active-session deletion independently. Global settings
are shared; project admins can override either with **New here → Studio session defaults**
in the project’s settings. Both
default to Standard. To use Studio at `/`, an owner can select **Preferences → This Pi
→ Start app → Studio** for everyone on this Pi. Explicit `?app=` links and
workspace **Opens with** settings remain independent. Removing automatic
management does not reset a previously saved choice.

Session Dock has been retired. Remove any `dotfiles.pi-roam.session-dock`
or `dotfiles.pi-roam.view-shortcuts` declarations before switching. Stop Pi
Roam first. Home Manager drops the managed link and policy; remove separately
installed copies yourself. Coding uses its own native panes and commands.
`settings.nix` declares [Studio defaults](plugins/studio/plugins/studio/README.md#studio-defaults)
under `kinds."local.studio.defaults".value` when Studio is enabled. Use
**Customize layout → Reset Studio preferences** to drop personal overrides.
Worktree Session contributes project actions instead of replacing `StartComposer`.

### Studio Suite distribution

`nix build .#pi-roam-studio` assembles [Studio Suite](plugins/studio/README.md)
from the same runtime sources as the individual installations. The result is one
ready-to-load repository, not a meta-plugin. Its `chord.plugins` names eight
separate directories. Studio does not require the companions; the current
session's menu contributions determine the preferred views. Home Manager still
sets this workstation's session methods, panel sizes and Session info placement;
these are not shipped as part of the suite. The GitHub and machine plugins are
separate installations.

```sh
suite=$(nix build .#pi-roam-studio --no-link --print-out-paths)
npm pack "$suite" --offline --ignore-scripts
```

For a manual install, unpack the tarball with `--strip-components=1` into an
empty plugin repository as described in the suite README. For Home Manager,
set `dotfiles.pi-roam.studio.suite = true;` with Studio and Review Workbench
both enabled. The default is **false**, keeping existing plugin paths stable.
Stop Pi Roam and back up its data before changing installation mode in either
direction. Never install the archive alongside the Home Manager plugins.

For isolated Chromium checks, export `STUDIO_SUITE` as the absolute path to the
build result or the extracted archive. With the usual browser test setup run
`plugins/studio/tests/integration.mjs` from the suite root (test name `Studio Suite`) and
`plugins/viewers/tests/workflow.mjs` (test name `review: studio`).

## GitHub read-only plugin

`plugins/github-read/` provides the `local.github` Pi Roam plugin. Home
Manager installs it in the shared plugin root when Pi Roam is enabled. See its
README for connection setup, PAT permissions, access boundaries and limitations.
The plugin has no bundled runtime dependencies; Pi Roam supplies its SDK.

Stop Pi Roam before switching. If a Pi already has a source or a Pi-specific
copy of `local.github`, back up its data and remove that source or copy before
switching; a Pi-specific copy takes precedence over the shared one. Verify
which copy is loaded and that existing connections still work afterwards. This
migration and the Nix-built plugin have not yet been verified end-to-end.
Disabling Pi Roam removes the shared link, not saved connection data or secrets.

Run the source tests with Node 24 or newer: `npm test` in
`home-manager/pi-roam/plugins/github-read/`. The integration test and plugin
check additionally require the Pi Roam SDK (`npm install --ignore-scripts` in
that directory).

## Review plugins

[Review Workbench](plugins/studio/docs/review-workbench.md) installs Explorer, Review changes, Viewers
and Threads as a single `pi-roam-review-workbench` package. Set `dotfiles.pi-roam.review-workbench.enable = false`
to omit it or use Pi Roam’s Plugins page to toggle individual plugins. Studio is independent.

## Threads plugin

`plugins/studio/plugins/threads/` provides `local.threads` in the shared plugin root
by default. See its README for usage, dependencies, data handling
and limitations. Stop Pi Roam before switching. If a Pi already has a source
or Pi-specific copy of `local.code-threads` or `local.threads`, back up its
data and remove that source or copy before switching. Never load both names:
Threads reuses the old tables, transcript entry kind and tool switches. The
Home Manager switch replaces the old shared link. Verify the loaded copy and
existing threads afterwards. Disabling Pi Roam removes the shared link, not
saved thread data.

## Worktree sessions

Home Manager installs [local.worktree-session](plugins/studio/plugins/worktree-session/README.md) without
patching Coding or Sessions. In the project menu select
**New session with worktree…**, then choose a project, machine and
folder. **New worktree** creates a branch and checkout from HEAD or a local
branch; **Local** uses the selected folder. **Start session** (Cmd/Ctrl+Enter)
opens an empty session without sending a prompt.

Standard **Archive** and **Delete…** never remove a checkout or branch.
For a combined operation, use the session's `⋯` → **Delete with worktree…**.
Git cleanup is opt-in and blocked if another session or visible archive uses
the folder. Removing the checkout discards uncommitted and ignored files.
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
