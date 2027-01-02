# Viewers

Threads and direct links open resources through `SessionParts`.
The app chooses placement. A machine and absolute path identify a file. A
comparison also identifies the repository, revision range and relative path.
No content is serialized into links. Restored comparisons re-read the list
through `pi.vcs` before requesting the patch. Working-tree comparisons are
live data, not snapshots.

**Copy path** in the tab menu copies the path shown in that tab’s header:
an absolute path for a file, a repository-relative path for a comparison.
It works without switching to the tab.

Explorer embeds `FileViewer` in its own tabs, with the same source, annotation
and media renderers as a session tab. Reopening reads the current file and
restores its scroll position. Review Mode embeds `SnapshotViewer` instead;
neither file tree launches ordinary session tabs.

Click a line number or drag to select lines. Shift extends a selection.
Use Split/Unified to change diff layout. Open in Files delegates to the host's
standard file viewers, including rendered Markdown and binary media.

Diff context expansion works without Threads. Annotation providers can add
cards, markers and editing tools to the built-in source, diff and media views.
When several tools match, choose one before selecting a line or region.
See [Annotation API](ANNOTATIONS.md) for registration and lifetime rules.

Threads optionally provides inline comments and region review. Starting an inline editor
keeps the preview tab and disables Reload. Send delivers a comment immediately to the
session’s main agent. Closing a tab or reloading discards unsubmitted text.

## Images and PDFs

Viewers opens PNG, JPEG, WebP and PDF files (up to 32 MiB) directly. Use
HTTPS or localhost. The toolbar supports zoom, reset and PDF page navigation.
Without annotations, dragging scrolls on touch screens; it never creates a
selection or sends anything to an agent. Use Open in Files for other formats.

`RenderProps.media` is available to the selected renderer for
supported file resources. Call it without options for a read-only view, or
provide `MediaOptions` from `../../review-sdk/contract.web.ts`:

- `toolbar` adds actions. `blocked` locks page navigation while editing.
- `focus` requests a one-based page on a matching file hash. Pass a new object
  for each jump, not for every render.
- `annotate(page)` enables rectangle selection unless `selectable` is false. Return `overlay` for markers
  positioned relative to the page, and `below` for editors and lists. This
  callback runs during render; use components for state and effects.
- `page.selection` provides `box`, `clear()`, optional PDF `text()` and
  `snapshot(max)` (JPEG as base64, limited to `max` characters). Coordinates
  use 0–10000 per axis, independent of zoom. Use `bounds()` in `../../review-sdk/media.ts`
  to position an overlay. Extracted text may include invisible content; ask
  before sharing it. The surface itself neither stores nor sends annotations.

PDF.js is prepared at build time from the pinned package without a CDN or CSP changes.
