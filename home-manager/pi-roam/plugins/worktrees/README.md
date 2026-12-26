# Worktrees

Open a project's `⋯` → **New session with worktree…** in Coding, or choose
that creation method and press **+** in Studio. The project action opens a
sheet; it does not replace the standard `StartComposer` in any app.
Pick a project or Global, a machine and a folder. On a project's own machine its folder is fixed; switching machines starts with the same path, which you can change. Check that it is the intended repository on that machine.

- **New worktree** creates a new branch from HEAD or a local branch, even one in use, without switching the source checkout. The new branch names the session unless you enter a name. **Local** uses the selected folder directly (unnamed sessions take their name from the first message). Global, scratch locations and non-Git folders require explicit Local confirmation. A missing folder or failed Git probe blocks Start; correct the folder or machine and refresh. For a non-Git folder, confirm Local explicitly, including after a repository disappears.
- **Start session** (Cmd/Ctrl+Enter) creates an empty session immediately. Model and thinking start from Session defaults and can be changed for this session; privacy follows the defaults. No settings are written back. An existing session keeps its own settings. If checkout succeeded but session creation failed, retry in the same form to reuse the checkout. Retry checks the registered root, branch, commit and project folder again. Returning to settings keeps the checkout on disk.

For existing worktrees, open **Worktrees** in a project's row menu to start a session, or in a session's **+** menu to move the displayed conversation. A main conversation move also changes the session default. Pick a machine and Git folder with the standard location picker. Only people with Machine Use in that project may run Git. Use trusted repositories: Git filters may execute during checkout. No fetch, stash, copying of uncommitted changes or post-checkout hooks.

## Delete a session with its worktree

Open the **session** row's `⋯` → **Delete with worktree…**. Standard **Delete…** and **Archive** are unchanged: neither removes files or branches. All deletion requires the usual permission on the parent. The two extra choices start unchecked:

- **Delete session only** permanently deletes the session and its history, not Git resources. This does not wait for Git or require a working machine.
- **Remove worktree** removes the entire checkout containing the main conversation's folder, not just a project subdirectory. Another session using it (including a subagent), a visible archive, or failure to verify use blocks Git cleanup, not session-only deletion. Names are shown only when accessible. Use **Recheck worktree** after moving other sessions. Check the scope limitations below.
- **Delete local branch** additionally requests deletion of a verified merged branch under the rules below. There is no forced branch deletion.

**Discarding changes:** Only this single-session flow can use `git worktree remove --force`. Stop other writers first. Review the red list, including staged, unstaged, untracked (`??`) and ignored (`!!`) files. To discard these changes permanently, select **Remove worktree**, type the exact branch name and press **Force delete…**. Keeping the branch does **not** preserve uncommitted work. Unverifiable changes (e.g. unsupported file types, a nested repository, or over 1,000 status entries) require manual cleanup. Locked, detached and main checkouts, submodules and hidden index entries are not eligible.

The server checks the session, folder, references, branch, commit and change snapshot before deleting the session as the caller. It then checks the checkout and references again without excluding the deleted session. New use or changed files stop cleanup. These operations are not atomic: if cleanup fails after session deletion, the session cannot be restored. Refresh **Worktrees** and check Git before taking further action.

## Remove and clean up

1. Open **Worktrees** from the project's `⋯` menu or a session's `+` menu. Select the main checkout as the source and refresh. Move any sessions you want to keep to a different folder first. Archiving alone does not release a worktree.
2. Pick an unused checkout and **Remove…**, or **Clean up…** to select several. The bulk action appears only when there are candidates. Check the paths and stop any other users, terminals and editors. The session scan cannot see all uses (below).
3. Confirm that nothing else uses the folders. Leave **Delete merged local branches** off to keep all branches. If enabled, only the local branches named beside that option are requested for deletion. Changing the selection resets both confirmations. Review the counts, then confirm removal.
4. Cleanup runs in order, rechecking each worktree. It stops on the first failure without rolling back completed removals. Go back to refresh. A folder may be gone even if Git refused to delete its branch. A retained branch can be checked out again via **New worktree → Existing branch**.

Only a new branch created by this version with a known local base gets a record (`pi-worktree` in the linked checkout's private Git directory, not a tracked file or shared Git config). For HEAD this records the checked-out branch, not a detached commit. Git removes the record with the checkout. Older worktrees, existing branches, missing or mismatched records, protected branch names and unknown bases never qualify for branch deletion. The record is not proof against another writer with filesystem access.

The branch tip must be an ancestor of the recorded base's current tip, not merely merged elsewhere. Squash merges may not qualify. The plugin checks again after `git worktree remove`, then uses `git branch -d`, which can additionally refuse based on upstream, HEAD or another checkout. Neither **Remove…** nor **Clean up…** uses force. No remote deletion or unattended cleanup.

## Scope and safety

- Start with the project's default folder. On another machine pick the corresponding repository there; paths and mounts are not translated. Only POSIX paths are supported. The parent of the main checkout must be writable.
- List the main checkout and `<main>.worktrees/<project-id>/<12 hex digits>` registered with Git. Keep the selected subdirectory. Other projects, old `.pi-…` folders and arbitrary linked checkouts are not adopted. Branches and Git metadata are shared. A directory name is a filter, not proof of ownership. Avoid sharing a checkout across projects or machines.
- Checkout happens on confirmation, not first send. If starting or moving fails, refresh and reuse the checkout. Only explicit Git cleanup alters worktrees when deleting a session. No database or background cleanup.
- **In use** checks this project's direct live sessions and the reader's visible direct session archives, including non-archived subagents, on the selected machine. Refresh to rescan. It cannot detect hidden archives, other projects, other Pis, archived subagents, external programs or aliases on another machine. Moving a session to another project does not move its files.
- **Remove** is manual. Check other users and stop editors and shells first. Recheck the Git registration, branch, commit, session references and status before non-forced removal. Refuse main, locked, detached, selected source, modified, untracked, ignored, submodule and hidden-index cases. Branch deletion is separately opt-in. These checks are not a filesystem lock.

## Design and review notes

- The rail action opens a page-owned sheet, while the session side entry binds to the displayed conversation. Both render the same picker. The server receives a project workspace, not a client-provided directory namespace. It checks the workspace kind and Machine Use. Session creation and moves use the person's native Make and Configure capabilities. The plugin does not edit project defaults.
- Derive the namespace from the first `git worktree list --porcelain -z` record, never the selected linked checkout. Compare the whole project path segment and a single generated leaf. Never offer another project's checkout via an existing branch; Git's branch occupancy is repository-wide. The server reconstructs the eligible set on selection, creation and removal, not just when drawing rows.
- `usage.ts` combines a server selection of direct sessions and a caller-scoped archive list. It reads the Sessions source registered with `PlaceFolders` rather than the aggregate that treats failures as empty. This is a snapshot, not a lease. A positive match blocks removal; a negative result still requires human confirmation. A failed scan aborts the request.
- Tests cover the Git filter and removal guards, archive lookup after restart, cross-project requests and the start screen and both management entry points, and the session deletion sheet at desktop and phone widths. See the parent Pi Roam README for commands.
