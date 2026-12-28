{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./defaults.ts
    ./server.ts
    ./preferences.tsx
    ./sessions.tsx
    ./session-menu.tsx
    ./session-providers.tsx
    ./web.tsx
    ./mobile.tsx
    ./mobile.module.css
    ./tools.tsx
    ./tools.module.css
    ./lower.tsx
    ./panels.ts
    ./frame.tsx
    ./views.tsx
    ./view-preferences.ts
    ./placement.ts
    ./workspace.tsx
    ./mark.tsx
    ./layout.module.css
  ];
}
