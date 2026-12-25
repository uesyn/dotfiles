# Pi Roam

The experimental package uses the published npm release of
`@earendil-works/pi-roam` and its dependencies, including `pi-env`. Nix fetches
and verifies the npm tarballs using `package-lock.json`, with no separate daemon
hashes, and wraps the release entry point with nixpkgs' Node.js 27 (currently an
alpha). npm lifecycle scripts are disabled. The published pi-env daemons are
kept unchanged for local use and deployment to SSH machines. Runtime settings,
data, logs and caches remain outside the Nix store. The flake offers the package
on x86_64-linux, aarch64-linux and aarch64-darwin; only x86_64-linux has been
built and run so far.

Build with `nix build .#pi-roam`. Home Manager installs it by default; set
`dotfiles.pi-roam.enable = false;` to disable it. The existing Pi coding agent
and its configuration are separate. Stop Pi before switching Home Manager, then run
`home-manager switch --flake . --impure -b backup --show-trace`.

To update, change the exact version in `package.json` and regenerate the lock:

```sh
npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefix home-manager/pi-roam
nix build .#pi-roam
```

Review both files and repeat the runtime checks after updates; updating nixpkgs
can also change Node. No global npm install or install script is used.

At 1.11.0 the build, version command, temporary server start and stop, HTTP
root and plugin listing have been tested on x86_64-linux. Start and stop also
succeeded with `PI_ROAM_LOCAL_PI_ENV=1`. The daemon files have been checked
byte-for-byte against the npm release, and an x64 daemon connection reports
version 1.11.0. The Nix build checks that Pi Roam finds and can start npm next
to its Node executable. A request for a nonexistent npm plugin reached npm's
registry lookup; installing an actual npm plugin has not yet been tested.
Local session and browser interaction, and SSH deployment to Linux x64 and
arm64, are also unverified. Do not treat the package as production-validated
until the remaining checks pass.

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

`plugins/btw/` provides `local.btw`, installed in the shared plugin root when
Pi Roam is enabled. See its README for usage, model costs, and read-access
limitations. Stop Pi Roam before switching. If a Pi already has a source or
Pi-specific copy of `local.btw`, remove it before switching: a Pi-specific copy
takes precedence over the shared one. Verify the loaded copy after switching;
the shared-root installation has not yet been verified end-to-end.

## View Shortcuts plugin

`local.view-shortcuts` adds a right-aligned row above desktop session tabs
without patching Coding or replacing the + menu. Home Manager installs it by
default. See [View Shortcuts](plugins/view-shortcuts/README.md) for icon,
label and ordering options and how placement differs in multi-split layouts.

## Terminal Dock plugin

`plugins/terminal-dock/` provides `local.terminal-dock`, installed in the shared
plugin root when Pi Roam is enabled. It adds a resizable desktop terminal below
coding sessions; see its README for usage and limitations. Stop Pi Roam before
switching. If a Pi already has a source or Pi-specific copy of
`local.terminal-dock`, remove it before switching: a Pi-specific copy takes
precedence over the shared one. Verify the loaded copy and dock after switching.
The shared-root installation has not yet been verified end-to-end.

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

## Threads plugin

`plugins/threads/` provides `local.threads` in the shared plugin root
when Pi Roam is enabled. See its README for usage, dependencies, data handling
and limitations. Stop Pi Roam before switching. If a Pi already has a source
or Pi-specific copy of `local.code-threads` or `local.threads`, back up its
data and remove that source or copy before switching. Never load both names:
Threads reuses the old tables, transcript entry kind and tool switches. The
Home Manager switch replaces the old shared link. Verify the loaded copy and
existing threads afterwards. Disabling Pi Roam removes the shared link, not
saved thread data.

## Worktree sessions

The Nix build patches the bundled Coding and Sessions plugins. Check both
patches in `worktrees/` against each Pi Roam update, not just the lockfile.
The start screen omits the large Pi mark.

Use **Change folder** on the start screen or **Change location…** in the
command menu (also the computer icon in the composer). The same picker still
accepts ordinary folders and other machines. In a Git folder with a commit it
also lists Git worktrees. Select a different repository as the location first
to work with its branches. The project default is unchanged.

- **New worktree…**: choose HEAD or another local branch, then type a branch
  name in the command field or accept the suggested name.
- **Existing branch…**: check out a local branch in a new worktree.
- A checked-out branch offers **Share folder**. Changes there are shared.
- At session start, **Create on send** defers checkout until the first message.
  During a conversation, **Create and move** checks out and changes the
  conversation's actual location, not just a terminal's working directory.
  The normal session rules apply: moving the main conversation also changes
  the session default; moving a subagent only changes that conversation.

New checkouts are siblings `<repository>.pi-<id>` on the selected machine,
keeping the project subdirectory. The parent must be writable. Only people
with Machine Use can use the Git actions. No fetch, stash, copy of uncommitted
files or post-checkout hooks. Use trusted repositories: checkouts can run Git
filters. The Chat tab reads the main conversation's branch on open, location
change and window focus.

### Archive and delete

The Sessions server records checkouts created here and claimed by a session
on make or move, including checkouts the session has since moved away from.
Existing folders, shared checkouts and worktrees predating this feature are
not adopted. Each receipt also has a unique marker in the linked worktree's
Git administration directory. No cleanup searches the filesystem by name.

Archiving keeps all checkouts and their receipts without prompting.
Only permanent session deletion (including deletion from the archive) triggers
cleanup. The server checks the receipts in the background
(every four seconds while managed worktrees exist). It removes clean, unused
checkouts via `git worktree remove`, **never the branch**. For uncommitted,
untracked or ignored files the creator gets a Pi Roam confirmation sheet per
worktree. **Force remove** discards those files; **Cancel** keeps the folder.
Neither choice undoes deletion. No reply within five minutes or a
restart during the prompt keeps the checkout. The server checks ownership,
permissions, session references, branch, HEAD and Git status again on approval.
This is not a filesystem lock: stop external programs before confirming;
status does not detect every edit within an already modified file.

Locked, replaced, shared, inaccessible or unverifiable checkouts are left for
manual review, as are submodules, hidden index changes and a checkout whose
session failed to start. The server only knows about its own Pi's locations,
not other Pis, external editors or shells. Use `git worktree list` to inspect.
Worktrees isolate files, not Git refs,
processes or machine access.

Run from the repository root with Git identity configured and Node 24+.
The browser test needs `CHROMIUM_BIN` set to Chromium and uses the built
package's test provider, not the running Pi or a real model:

```sh
node --test home-manager/pi-roam/worktrees/test/git.test.ts
(
  set -eu
  : "${CHROMIUM_BIN:?set the path to Chromium}"
  out=$(nix build .#pi-roam --no-link --print-out-paths)
  deps=$(nix-store -q --references "$out" | grep -- '-dotfiles-pi-roam-node-modules-')
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  ln -s "$deps/node_modules" "$tmp/node_modules"
  cp home-manager/pi-roam/test/worktree-browser.test.ts "$tmp/"
  cd "$tmp"
  PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test worktree-browser.test.ts
)
```
