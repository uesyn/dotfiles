{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./checkouts.ts
    ./contract.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./server.ts
    ./usage.ts
    ./web.tsx
    ./worktree-git.ts
    ./worktree-runner.ts
    ./worktrees.module.css
  ];
}
