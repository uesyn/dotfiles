# Studio Suite for Pi Roam

Studio targets the Pi Roam revision pinned by this checkout (`295ba95`,
1.12.0 with the public `WorkspaceChanges` API). The original npm 1.12.0
release alone is insufficient. Studio requires all six
companion plugins below. Each retains its own ID; disabling a dependency also
affects Studio. Explorer and Changes replace the stock navigation panes only
inside Studio. Personal and Global layout choices still control placement. See [Studio](plugins/studio/README.md)
for layout, mobile navigation and session settings.

| Plugin | Role |
| --- | --- |
| Studio | Session navigation, tabs, split panels and floating dialogs |
| Explorer | Persistent file tree |
| Changes | Revision and diff navigation; requires Viewers |
| Viewers | Files, comparisons, images and PDF documents |
| Threads | Contextual review conversations |
| Btw | Private side questions |
| Worktree Session | Create and remove Git worktree sessions |

## Installation

Use **one** installation source. Stop Pi Roam and back up its data before
migrating. Remove any separate copies of these plugin IDs first. Extract a
built archive into an empty plugin directory, then start Roam:

```sh
mkdir -p ~/.config/pi/plugins/studio-suite
tar xzf pi-roam-studio-0.1.0.tgz --strip-components=1 -C ~/.config/pi/plugins/studio-suite
```

The seven plugin IDs are `uesyn.<directory>`.
When upgrading from `local.*`, remove old copies first. This is a clean start:
old settings, review data, tool switches and browser layouts are not imported
or erased. Review permissions and select Studio again as the default app if
needed. Use `uesyn.studio.app` for links and `uesyn.studio.defaults` for policy.
Project **+** always opens Worktree Session, including its explicit Local
option. Session deletion uses the Worktree Session confirmation. By default it
keeps the checkout and branch. Studio lists only active sessions.

## Development

This folder is the package root. Use Node.js 26.15.1 or later, npm and Git.
Packing needs no Home Manager or Nix. Type checks and tests use the flake's
`pi-roam-unwrapped` build via Nix, or set `PI_ROAM_UNWRAPPED` to its absolute
output path. `sh tests/with-roam.sh <command> ...` runs individual checks in
a disposable copy with the pinned SDK, leaving `node_modules` untouched.

```sh
npm ci
npm run typecheck
npm test
npm pack
```

`prepare` builds the pinned PDF.js modules and local image decoders into
`review-sdk/generated/` and includes their licenses. The archive does not
need an install step. Never put the development checkout with a nested Pi
Roam SDK in the live plugin directory. `package.nix` is an alternative build
using the same manifest and preparation script. Update its fixed hash when
updating PDF.js.

`plugins/` holds each plugin's runtime files and local tests. The package test
command also uses shared fixtures in `tests/`. Set `PI_ROAM_BROWSER_TESTS=1`
and `CHROMIUM_BIN` for isolated browser tests. Set `STUDIO_SUITE` to the
absolute path of an extracted archive to test the distribution as well.
See the [Studio review design](docs/review.md).
