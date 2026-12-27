{
  lib,
  callPackage,
}:
let
  plugin = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./README.md
      ./UPSTREAM.md
      ./anchors.ts
      ./batch.tsx
      ./budget.ts
      ./changes-pane.tsx
      ./comments.tsx
      ./contract.server.ts
      ./contract.ts
      ./contract.web.ts
      ./file-section.tsx
      ./file-tree.tsx
      ./integration.tsx
      ./legacy.ts
      ./media.tsx
      ./messages.ts
      ./package.json
      ./plugin.json
      ./plugin.ts
      ./send.ts
      ./sent-row.tsx
      ./server.ts
      ./source.tsx
      ./store.ts
      ./tools.ts
      ./tree-model.ts
      ./vcs-object.ts
      ./vcs.module.css
      ./web.tsx
      ./worker.ts
    ];
  };
in
callPackage ../review-package.nix {
  name = "threads";
  src = plugin;
  media = true;
}
