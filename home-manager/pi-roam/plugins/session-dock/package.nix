{ lib, runCommand }:
let
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./dock.module.css
      ./toolbar.tsx
      ./settings.ts
      ./server.ts
      ./preferences.tsx
      ./package.json
      ./plugin.json
      ./plugin.ts
      ./README.md
      ./shortcuts.module.css
      ./shortcuts.ts
      ./web.tsx
    ];
  };
in
runCommand "pi-session-dock" { } ''
  mkdir -p "$out"
  cp ${src}/* "$out/"
''
