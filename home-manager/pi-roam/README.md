# Pi Roam

The experimental package uses the published npm release of
`@earendil-works/pi-roam` and its dependencies, including `pi-env`. Nix fetches
and verifies the npm tarballs using `package-lock.json`, with no separate daemon
hashes, and wraps the release entry point with nixpkgs' Node.js 27 (currently an
alpha). npm lifecycle scripts are disabled. The published pi-env daemons are
kept unchanged for local use and deployment to SSH machines. Mutable settings,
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

`plugins/btw/` provides `local.btw`, installed in the shared plugin root when
Pi Roam is enabled. See its README for usage, model costs, and read-access
limitations. Stop Pi Roam before switching. If a Pi already has a source or
Pi-specific copy of `local.btw`, remove it before switching: a Pi-specific copy
takes precedence over the shared one. Verify the loaded copy after switching;
the shared-root installation has not yet been verified end-to-end.

## Studio app

Home Manager installs [Studio](plugins/studio/README.md) (`local.studio`)
without changing the Start app. Set `dotfiles.pi-roam.studio.enable = false;`
to omit Studio. To use it at `/`, an owner can select **Preferences → This Pi
→ Start app → Studio** for everyone on this Pi. Explicit `?app=` links and
workspace **Opens with** settings remain independent. Removing automatic
management does not reset a previously saved choice.

Session Dock has been retired. Remove any `dotfiles.pi-roam.session-dock`
or `dotfiles.pi-roam.view-shortcuts` declarations before switching. Stop Pi
Roam first. Home Manager drops the managed link and policy; remove separately
installed copies yourself. Coding uses its own native panes and commands.
Studio keeps tool ordering and icons in page slots, not the old dock settings.
Worktrees contributes project actions instead of replacing `StartComposer`.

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

The review stack works with Pi Roam session hosts, without patching the host or
requiring Studio. In Coding use the session + menu. In Studio try **Explorer**
as the Filer and **Threads** in Upper right; **Review changes** can be placed
in another group. A file or comparison opens as a grouped preview. The host
owns layout, navigation history and preview replacement.

| Plugin | Responsibility | Without Threads |
|---|---|---|
| [Explorer](plugins/explorer/README.md) | Working tree and optional path counts | Opens Viewers or falls back to Files |
| [Review changes](plugins/changes/README.md) | Revision selection, changed paths, Viewed | Uses pi.vcs and Viewers |
| [Viewers](plugins/viewers/README.md) | Resource routes, validation, renderer selection | Source, unified/split patches, images and PDFs |
| [Threads](plugins/threads/README.md) | Private drafts, inline review, inbox, delivery | Optional for the other three |

`plugins/review-kit/` is a local source package, not a fifth plugin. Each
bundle gets its own copy. `contract.web.ts` contains the named side token,
optional FileIndex and ReviewAnnotations components and the versioned
ViewerExtensions registry. The host shows every matching toolbar contribution
(e.g. Viewed) and the first matching replacement renderer in plugin order.
The built-in viewers compose all matching [annotation providers](plugins/viewers/ANNOTATIONS.md).
The user chooses a tool when multiple providers can edit. Threads contributes
its provider and file index through Components so it also works without Viewers.

The line renderer, drag selection, tree and media surface are shared with the
combined view. Viewers selects the surface for a file and manages patch
expansion. Threads adds region markers, inline forms and saved crops. To keep both
plugins usable independently, Viewers and Threads each bundle the same
PDF.js build. Explorer and Review changes do not bundle it.
Only session-local, permission-checked Files
and VCS calls fetch data; route segments never carry comments or patch data.

For local development install the Pi Roam peer, TypeScript and type packages
in a parent directory. Install each review plugin's runtime dependencies with
`npm install --install-links --ignore-scripts --omit=dev --legacy-peer-deps`
inside its directory, then `npm run prepare` in both `plugins/viewers/`
and `plugins/threads/`. The
copy rather than a symlink matters: plugin bundles cannot escape their roots.
Run `npm run typecheck` in each of the four plugins. Run `npm test` in Threads
and Viewers, with `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` for the browser
cases. They use disposable servers; the Studio test loads the sibling plugin.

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

Home Manager installs [local.worktrees](plugins/worktrees/README.md) without
patching Coding or Sessions. In the project menu select
**New session with worktree…**, then choose a project, machine and
folder. **New worktree** creates a branch and checkout from HEAD or a local
branch; **Local** uses the selected folder. **Start session** (Cmd/Ctrl+Enter)
opens an empty session without sending a prompt.

Open **Worktrees** from a project's `⋯` menu to start in an existing checkout,
or from the session's `+` menu to move a conversation. Use **Remove…** for one
unused checkout or **Clean up…** for several. Branches are kept by default;
only verified merged local branches can be deleted with explicit confirmation.
Standard **Archive** and **Delete…** never remove a checkout or branch.
For a combined operation, use the session's `⋯` → **Delete with worktree…**.
Git cleanup is opt-in and blocked if another session or visible archive uses
the folder. Only this dialog allows discarding uncommitted changes by typing
the branch name. See the [safety limits](plugins/worktrees/README.md#delete-a-session-with-its-worktree).

Old `.pi-…` folders are neither migrated nor removed. Use `git worktree list`
to find them and the normal Change location command to keep using them.
Review old checkouts by hand. The plugin manages only its own project path
layout, not legacy receipts. Read the plugin README for removal limits.

Run the tests from the repository root with Git identity configured. To
include the browser test, set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN`.

```sh
(
  set -eu
  out=$(nix build .#pi-roam --no-link --print-out-paths)
  deps=$(nix-store -q --references "$out" | grep -- '-dotfiles-pi-roam-node-modules-')
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  ln -s "$deps/node_modules" "$tmp/node_modules"
  cp -r home-manager/pi-roam/plugins/worktrees "$tmp/"
  cd "$tmp/worktrees"
  node --import @earendil-works/pi-roam/v1/testing/register --test test/*.test.ts
)
```
