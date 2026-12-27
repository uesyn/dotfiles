# Review Workbench

`pi-roam-review-workbench` is one npm package providing four independent Pi Roam plugins.
The root `package.json` lists the plugin folders in `chord.plugins`. Each
`plugin.json` retains its own identity and runtime dependencies. Studio is a
separate host, not part of this package.

## Installation

Home Manager installs one shared repository at `~/.config/pi/plugins/review-workbench`
when Pi Roam is enabled. Set `dotfiles.pi-roam.review-workbench.enable = false` to omit
it. Use the Plugins page to switch individual plugins on or off. Review
changes requires Viewers. The other plugins can run independently.

Stop Pi Roam before switching from separate plugin directories. Back up your
data and avoid installing another copy of these plugin IDs from npm, a folder
or a Git source alongside the shared repository. The Home Manager switch
replaces its old four links; check loaded versions, permissions and existing
drafts after restarting. This packaging change does not rename RPCs or tables.

Contract consumers should replace the old `pi-threads` dependency with
`pi-roam-review-workbench`. The old `pi-threads/contract.ts`, `pi-threads/contract.web.ts`
and `pi-threads/contract.server.ts` imports become `pi-roam-review-workbench/threads/contract`,
`pi-roam-review-workbench/threads/contract.web` and `pi-roam-review-workbench/threads/contract.server`.
The former SDK is now part of this package, not a separate dependency.

### Migrating to the Threads review RPC v2

`local.threads.review` no longer provides `stack`, `files` or `patch`. Use the
standard `Vcs` remote for these calls. Import VCS schemas, types and constants
directly from Pi Roam instead of relying on the Threads contract to re-export them:

```ts
import { Vcs, RepoPath, VcsRange, type ChangedFile } from "@earendil-works/pi-roam/v1/vcs";
import { Vcs as Threads } from "pi-roam-review-workbench/threads/contract";
```

Use `Threads` for comments and drafts. Existing stored threads need no migration.

## Interfaces

The review stack works with Pi Roam session hosts, without patching the host or
requiring Studio. In Coding use the session + menu. In Studio try **Explorer**
as the Filer and **Threads** in Upper right; **Review changes** can be placed
in another group. A file or comparison opens as a grouped preview. The host
owns layout, navigation history and preview replacement.

| Plugin | Responsibility | Without Threads |
|---|---|---|
| [Explorer](explorer/README.md) | Working tree and optional path counts | Opens Viewers or falls back to Files |
| [Review changes](changes/README.md) | Revision selection, changed paths, Viewed | Uses pi.vcs and Viewers |
| [Viewers](viewers/README.md) | Resource routes, validation, renderer selection | Source, unified/split patches, images and PDFs |
| [Threads](threads/README.md) | Private drafts, inline review, inbox, delivery | Optional for the other three |

`review-sdk/` is shared source, not a separate package or plugin. Each
facet still has its own module instances. `contract.web.ts` contains the named side token,
optional FileIndex and ReviewAnnotations components and the versioned
ViewerExtensions registry. The host shows every matching toolbar contribution
(e.g. Viewed) and the first matching replacement renderer in plugin order.
The built-in viewers compose all matching [annotation providers](viewers/ANNOTATIONS.md).
The user chooses a tool when multiple providers can edit. Threads contributes
its provider and file index through Components so it also works without Viewers.

Viewers selects the surface for a file, manages patch expansion and bundles PDF.js.
Threads adds region markers, inline forms and saved crops. Its standard Files
integration shares the line renderer and drag selection with Viewers.
Only session-local, permission-checked Files
and VCS calls fetch data; route segments never carry comments or patch data.

## Development and distribution

From this directory, use Node.js 26.15.1 or newer and Git. Install dependencies
once, at the package root. For the disposable browser tests keep the Pi Roam
SDK in a parent `node_modules` (or linked), outside this plugin repository,
so built-in plugin roots do not overlap the repository. The Studio case uses
`../studio/` from the checkout.

```sh
npm install --ignore-scripts --omit=dev --legacy-peer-deps
npm run prepare
npm run typecheck
pi-roam plugin check .
npm test
# Set CHROMIUM_BIN to a Chromium executable for browser tests.
PI_ROAM_BROWSER_TESTS=1 npm test
npm pack
```

For this layout install the dev dependencies listed in `package.json` in the
parent first. `npm pack` runs `prepare`, which generates static PDF.js modules
and copies their license. The tarball includes the generated files, so a
consumer does not need to run dependency install scripts. Home Manager uses
`package.nix` to generate the same files from the pinned PDF.js archive.
Update its hash when changing the dependency version.

External plugins import `pi-roam-review-workbench/contract.web` and `pi-roam-review-workbench/annotations`;
declare `local.viewers` in `requires` when contributing to `ViewerExtensions`.
See [Annotation API](viewers/ANNOTATIONS.md). Importing a contract is not a
substitute for loading the plugin in Pi Roam.
