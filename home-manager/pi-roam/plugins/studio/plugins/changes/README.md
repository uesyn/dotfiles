# Review

Open **Review** at the top right of Studio (the circled check mark on phones),
or use the standalone Review entry in a transcript host. Use the review target menu to choose:

- **Changes** (default): one row per path changed on disk or in the index since HEAD,
  including non-ignored untracked files (`U`). Clear **Include untracked files**
  for tracked files only. Staging unchanged bytes keeps working tree progress.
- **Staged only**: HEAD to the Git index, independent of later working tree edits.
- **A commit**: search the latest 100 commits by subject or ID. Review just
  that commit against its first parent, or an empty tree for a root commit.

On desktop, drag the divider to resize the tree.
Double-click to reset it. Review remembers the width separately
from Explorer, even when you switch review targets.

The tree shows `A` (added), `M` (modified), `D` (deleted), `T` (type changed)
and `U` (untracked). `S` means fully staged; `◐` means there are both staged
and unstaged changes. Search filters can show either group or just partial files.
Filtering by staging status changes membership, not the displayed diff.

For partial files, switch between **All changes** (HEAD to disk) and **Staged**
(HEAD to index) in the viewer. Marking the displayed diff affects that version
only. The tree, progress, and **Mark all** always use the listed version,
regardless of the diff selected in any tab. If edits cancel the staged change
on disk, the row is labeled **Staged only** and uses the index snapshot. Choose **Staged only**
from the target menu to review exactly what would be committed.

An unresolved Git conflict (`!`) stays in **Changes** even if the working
file matches HEAD. With Threads, comment on visible lines of the in-progress
HEAD-to-working-tree diff. Sending checks the quoted lines and the unresolved
snapshot again. Resolving the conflict invalidates that snapshot even if the
bytes are unchanged. Sent comments remain in Threads on the original version.
Resolve conflicts outside Review and refresh. Until Git reports resolution,
these paths are excluded from confirmations, progress and the staged list.
The live comparisons report the number of unresolved paths separately.

Switching targets preserves personal progress. Each commit has its own record;
Personal preferences remember only the last working mode. A selected commit
is kept only on the current page for the same session, conversation and location.
When HEAD changes, the next live scan starts fresh for both Changes and Staged only.
It never transfers confirmations to a new commit or resets shared Threads.
An untracked replacement at a staged deletion is not read. Review never stages files.

An empty list is not a completed review. Partial and unreadable results do
not count as complete. Refresh after terminal edits or wait for an agent turn.

Review shows changes with three lines of context on each side. Use the arrows
at a gap to reveal up to 20 more lines, or toggle **All lines** to read the
whole file in pages. Jumping to a diff row opens that row in full-text mode.
A page holds at most 20,000 unified lines or 500 KB (500,000 UTF-8 bytes) of
visible diff body, whichever comes first. Count context once and replacements
as two lines, including the one-byte line signs and original line endings.
Headers and folded lines don't count. Split uses the same pages. Expanding
context checks the file version again and keeps the original line numbers.

On desktop the floating workspace has its own tree, tabs, and maximize button.
Use Up/Down and Enter in the file tree, or Left/Right and Enter in the tab
strip. The active tab has a tinted background and underline. Check marks
indicate reviewed files, not which tab is active.
On a phone, choose a file in the full-screen list, use the layers button to
switch tabs, and the back control to return to the list. Closing the workspace
leaves ordinary Studio tabs untouched. Reopening in the same page restores
paths and filters for the same target and generation, not file contents. Selecting a restored
tab loads and verifies a new snapshot. Resume review restores the split or unified
layout and vertical scroll position. A changed file opens at the top with a notice.
Within an open workspace, switching
tabs retains the current snapshot, scroll position and editor.
Check a row to mark the listed version reviewed without opening the diff or
changing tabs. Select the file name to read the diff and mark that displayed
version reviewed instead. Both actions recheck the file before saving.
**Mark all** asks for confirmation before marking the unreviewed files that
match the current filters, including those in collapsed folders. The count
excludes unverified files. The selection is frozen when the prompt opens;
new files are not added, and stale versions are skipped. Progress is saved
per file, so an interruption does not undo earlier confirmations.

Use the arrows to navigate the filtered list separately. A new
edit makes the row Updated (also counted in Unreviewed). Reload the diff
before confirming; an old preview cannot confirm unseen bytes. To undo a
review, uncheck the row. Split and unified views use the same snapshot.
Threads, when enabled, can post from either side. Posts share their quotes
with the session. Personal review storage only keeps metadata, not file text.

Existing copies from pre-release versions are not imported
or shared. Archives preserve records. Permanent removal of a session or
person still retires the associated old stores. Removed directories on a
remote machine are collected on a subsequent authorized scan, not by waking
that machine. See the [review design](../../docs/review.md).
