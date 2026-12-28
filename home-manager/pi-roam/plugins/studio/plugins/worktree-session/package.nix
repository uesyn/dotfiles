{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./checkouts.ts
    ./contract.ts
    ./delete-session.tsx
    ./messages.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./server.ts
    ./usage.ts
    ./new-session.tsx
    ./web.tsx
    ./worktree-git.ts
    ./worktree-runner.ts
    ./worktrees.module.css
  ];
}
