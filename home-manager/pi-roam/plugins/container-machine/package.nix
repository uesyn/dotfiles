{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./contract.ts
    ./messages.ts
    ./package.json
    ./plugin.json
    ./plugin.ts
    ./runtime.ts
    ./server-connector.ts
    ./server.ts
    ./target-contract.ts
    ./targets.ts
    ./web.module.css
    ./web.tsx
    ./worker-connections.ts
    ./worker.ts
  ];
}
