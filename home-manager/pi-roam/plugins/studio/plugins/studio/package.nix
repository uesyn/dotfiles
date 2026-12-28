{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./LICENSE
    ./NOTICE
    ./provenance.json
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./messages.ts
    ./defaults.ts
    ./server.ts
    ./preferences.tsx
    ./settings.tsx
    ./sessions.tsx
    ./session-menu.tsx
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
