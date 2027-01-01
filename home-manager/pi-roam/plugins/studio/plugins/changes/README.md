# Review

Open **Review** at the top right of Studio (the check-circle on phones),
or use the standalone Review entry in a transcript host. Explorer shows
Git status badges without starting a review. First open fixes your Base to
HEAD for this session, machine, worktree and folder. Choose an earlier commit
from Base to include earlier changes. The confirmation resets only your own
progress; it never resets shared Threads. An unchanged Base keeps progress.

Choose the comparison next to Base. Studio remembers your choice for the next review:

- **Latest** (default): net working tree changes since Base, including untracked files (`U`)
  except those excluded by Git. Open Search and filter files → Untracked to see just those files.
- **Tracked**: the same working tree comparison without untracked files. Staging
  an unchanged file keeps its progress and comment placement in the working tree.
- **Staged**: compare Base to the Git index, not the working copy. To review
  just the next commit, select the current HEAD as Base. With an earlier Base,
  this includes changes committed since that point.

Switching comparisons does not change Base. Latest and Tracked share progress;
Staged has separate confirmations. A Base change resets both. Untracked files
at a staged deletion are not read as new files. Review never stages files.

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
