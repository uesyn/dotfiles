# Git changes

From a session's + menu, open **Git changes**. This navigator uses the
built-in `pi.vcs` service and requires Viewers. No second Git backend is
installed. Choose the working tree, all changes, a revision, or Shift-click a
second revision to select a range. Open a file for a dedicated diff preview.
Refresh after terminal edits; the list also reloads after agent turns. Reload
an existing preview explicitly to see a new patch.

Choose one or more Git statuses to show files matching any selected status.
Choose **All** to clear the filters. **Added** includes untracked files and
counts grouped new folders by the number of files inside. Counts on a partial
list only cover the listed results.

The list shows Git status, not review progress. Threads uses its own comment
store. The built-in Changes view and its comment store are unchanged.

## Personal review

Use **Review** on Studio's top bar (the check-circle on phones), or the
standalone Review entry in a transcript host. Explorer and Git changes
never start a review. First open fixes your Base to
HEAD for this session, machine, worktree and folder. Choose an earlier commit
from Base to include earlier changes. The confirmation resets only your own
progress; it never resets shared Threads. An unchanged Base keeps progress.

Latest is the net tracked change from Base, including later commits, staged
changes and working tree edits. Untracked files are excluded until added.
An empty list is not a completed review. Partial and unreadable results do
not count as complete. Refresh after terminal edits or wait for an agent turn.

On desktop the floating workspace has its own tree, tabs, and maximize button.
Use Up/Down and Enter in the file tree, or Left/Right and Enter in the tab
strip. The active tab has a tinted background and underline. Check marks
indicate reviewed files, not which tab is active.
On a phone, choose a file in the full-screen list, use the layers button to
switch tabs, and the back control to return to the list. Closing the workspace
leaves ordinary Studio tabs untouched. Reopening in the same page restores
paths and filters for this Base epoch, not file contents. Selecting a restored
tab loads and verifies a new snapshot. Within an open workspace, switching
tabs retains the current snapshot, scroll position and editor.
The checkbox on an unreviewed row opens the diff first. After
reading, mark the displayed version reviewed without leaving the file.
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
