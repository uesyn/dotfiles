{ lib }:
lib.fileset.toSource {
  root = ./.;
  fileset = lib.fileset.unions [
    ./README.md
    ./UPSTREAM.md
    ./anchors.ts
    ./batch.tsx
    ./budget.ts
    ./changes-pane.tsx
    ./changes-route.ts
    ./comments.tsx
    ./contract.server.ts
    ./contract.ts
    ./contract.web.ts
    ./diff-lines.tsx
    ./drag.ts
    ./file-section.tsx
    ./file-tree.tsx
    ./load.ts
    ./messages.ts
    ./package.json
    ./patch.ts
    ./plugin.json
    ./plugin.ts
    ./send.ts
    ./sent-row.tsx
    ./server.ts
    ./source.tsx
    ./store.ts
    ./tools.ts
    ./tree-model.ts
    ./turns.ts
    ./vcs-object.ts
    ./vcs.module.css
    ./web.tsx
    ./word-diff.ts
    ./worker.ts
  ];
}
