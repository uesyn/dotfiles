{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./sessions.tsx
    ./session-menu.tsx
    ./web.tsx
    ./tools.tsx
    ./lower.tsx
    ./panels.ts
    ./frame.tsx
    ./views.tsx
    ./placement.ts
    ./workspace.tsx
    ./mark.tsx
    ./layout.module.css
  ];
}
