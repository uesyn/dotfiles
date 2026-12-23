{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./btw.module.css
    ./contract.ts
    ./core.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./README.md
    ./web.tsx
    ./worker.ts
  ];
}
