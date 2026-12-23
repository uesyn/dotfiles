{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./contract.ts
    ./extra.ts
    ./features.ts
    ./github.ts
    ./logs.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./README.md
    ./server.ts
    ./web.tsx
    ./worker.ts
  ];
}
