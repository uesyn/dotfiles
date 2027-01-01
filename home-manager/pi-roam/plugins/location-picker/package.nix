{ lib, runCommand }:
let
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./plugin.json
      ./web.tsx
      ./browser.tsx
      ./messages.ts
      ./filer.module.css
      ./README.md
    ];
  };
in
runCommand "pi-roam-location-picker" { } ''
  cp -r ${src} "$out"
''
