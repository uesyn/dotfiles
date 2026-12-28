# Review Workbench

Explorer, Review changes, Viewers and Threads live in Studio Suite's `plugins/`.
The [suite](../README.md) and the standalone Home Manager build provide the
same four plugin IDs. Do not load both. New SDK consumers use `pi-roam-studio`;
the standalone build retains the `pi-roam-review-workbench` package name.

## Installation

Home Manager installs one shared repository at `~/.config/pi/plugins/review-workbench`
when Pi Roam is enabled. Set `dotfiles.pi-roam.review-workbench.enable = false` to omit
it. Use the Plugins page to switch individual plugins on or off. Review
changes requires Viewers. The other plugins can run independently.

Stop Pi Roam before switching from separate plugin directories. Back up your
data and avoid installing another copy of these plugin IDs from npm, a folder
or a Git source alongside the shared repository. The Home Manager switch
replaces its old four links; check loaded versions and permissions after restarting.

### Migrating to the Threads review RPC v3

Reload open pages and update custom clients together. New drafts, including
quotes and image selections, are visible to people in the session as soon as
they are saved. Agents only see published comments. The shared review starts
empty: it uses new tables and does not import any previous comments, drafts or
image selections. Back up the old data before switching. Sent messages in the
session transcript are separate.
See [Threads](../plugins/threads/README.md) for session permissions.

### Migrating from the original Threads review RPC to v2

`uesyn.threads.review` no longer provides `stack`, `files` or `patch`. Use the
standard `Vcs` remote for these calls. Import VCS schemas, types and constants
directly from Pi Roam instead of relying on the Threads contract to re-export them:

```ts
import { Vcs, RepoPath, VcsRange, type ChangedFile } from "@earendil-works/pi-roam/v1/vcs";
import { Vcs as Threads } from "pi-roam-studio/threads/contract";
```

Use `Threads` for comments and drafts.

## Interfaces

The review stack works with Pi Roam session hosts, without patching the host or
requiring Studio. In Coding use the session + menu. In Studio try **Explorer**
as the Filer and **Threads** in Upper right; **Review changes** can be placed
in another group. A file or comparison opens as a grouped preview. The host
owns layout, navigation history and preview replacement.

| Plugin | Responsibility | Without Threads |
|---|---|---|
| [Explorer](../plugins/explorer/README.md) | Working tree and optional path counts | Opens Viewers or falls back to Files |
| [Review changes](../plugins/changes/README.md) | Revision selection, changed paths, Viewed | Uses pi.vcs and Viewers |
| [Viewers](../plugins/viewers/README.md) | Resource routes, validation, renderer selection | Source, unified/split patches, images and PDFs |
| [Threads](../plugins/threads/README.md) | Session-shared drafts, inline review, inbox, delivery | Optional for the other three |

`review-sdk/` is shared source, not a separate package or plugin. Each
facet still has its own module instances. `contract.web.ts` contains the named side token,
optional FileIndex and ReviewAnnotations components and the versioned
ViewerExtensions registry. The host shows every matching toolbar contribution
(e.g. Viewed) and the first matching replacement renderer in plugin order.
The built-in viewers compose all matching [annotation providers](../plugins/viewers/ANNOTATIONS.md).
The user chooses a tool when multiple providers can edit. Threads contributes
its provider and file index through Components so it also works without Viewers.

Viewers selects the surface for a file, manages patch expansion and bundles PDF.js.
Threads adds region markers, inline forms and saved crops. Its standard Files
integration shares the line renderer and drag selection with Viewers.
Only session-local, permission-checked Files
and VCS calls fetch data; route segments never carry comments or patch data.

## Development and distribution

Run `npm install`, `npm run typecheck` and `npm test` at the suite root. The
browser tests stage only the requested plugins and generated assets outside
the development SDK. Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` to run
them. `npm pack` generates the distribution, including the PDF.js licenses.

External plugins import `pi-roam-studio/contract.web` and `pi-roam-studio/annotations`;
declare `uesyn.viewers` in `requires` when contributing to `ViewerExtensions`.
See [Annotation API](../plugins/viewers/ANNOTATIONS.md). Importing a contract is not a
substitute for loading the plugin in Pi Roam.
