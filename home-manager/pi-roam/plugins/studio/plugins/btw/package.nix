{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./btw.module.css
    ./context.ts
    ./contract.ts
    ./core.ts
    ./documents.ts
    ./messages.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./README.md
    ./server.ts
    ./questions.ts
    ./web.tsx
    ./worker.ts
  ];
}
