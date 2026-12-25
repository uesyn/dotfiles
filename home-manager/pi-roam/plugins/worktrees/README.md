# Worktrees

In Coding, open **Worktrees** in a project's row menu to start a session, or in a session's **+** menu to move the displayed conversation. A main conversation move also changes the session default. Pick a machine and Git folder with the standard location picker. Only people with Machine Use in that project may run Git. Use trusted repositories: Git filters may execute during checkout. No fetch, stash, copying of uncommitted changes or post-checkout hooks.

## Scope and safety

- Start with the project's default folder. On another machine pick the corresponding repository there; paths and mounts are not translated. Only POSIX paths are supported. The parent of the main checkout must be writable.
- List the main checkout and `<main>.worktrees/<project-id>/<12 hex digits>` registered with Git. Keep the selected subdirectory. Other projects, old `.pi-…` folders and arbitrary linked checkouts are not adopted. Branches and Git metadata are shared. A directory name is a filter, not proof of ownership. Avoid sharing a checkout across projects or machines.
- Checkout happens on confirmation, not first send. If starting or moving fails, refresh and reuse the checkout. Archive and deletion of a session do not alter Git. No database or background cleanup.
- **In use** checks this project's direct live sessions and the reader's visible direct session archives, including non-archived subagents, on the selected machine. Refresh to rescan. It cannot detect hidden archives, other projects, other Pis, archived subagents, external programs or aliases on another machine. Moving a session to another project does not move its files.
- **Remove** is manual. Check other users and stop editors and shells first. Recheck the Git registration, branch, commit, session references and status before non-forced removal. Refuse main, locked, detached, selected source, modified, untracked, ignored, submodule and hidden-index cases. No branch deletion. These checks are not a filesystem lock.

## Design and review notes

- The rail action opens a page-owned sheet, while the session side entry binds to the displayed conversation. Both render the same picker. The server receives a project workspace, not a client-provided directory namespace. It checks the workspace kind and Machine Use. Session creation and moves use the person's native Make and Configure capabilities. The plugin does not override model, privacy or project defaults.
- Derive the namespace from the first `git worktree list --porcelain -z` record, never the selected linked checkout. Compare the whole project path segment and a single generated leaf. Never offer another project's checkout via an existing branch; Git's branch occupancy is repository-wide. The server reconstructs the eligible set on selection, creation and removal, not just when drawing rows.
- `usage.ts` combines a server selection of direct sessions and a caller-scoped archive list. It reads the Sessions source registered with `PlaceFolders` rather than the aggregate that treats failures as empty. This is a snapshot, not a lease. A positive match blocks removal; a negative result still requires human confirmation. A failed scan aborts the request.
- Tests cover the Git filter and removal guards, archive lookup after restart, cross-project requests and both UI entry points at desktop and phone widths. See the parent Pi Roam README for commands.
