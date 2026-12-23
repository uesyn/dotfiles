{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./dock.module.css
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./README.md
    ./web.tsx
  ];
}
