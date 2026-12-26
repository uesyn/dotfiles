{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./sessions.tsx
    ./web.tsx
    ./tools.tsx
    ./panels.ts
    ./workspace.tsx
    ./mark.tsx
    ./layout.module.css
  ];
}
