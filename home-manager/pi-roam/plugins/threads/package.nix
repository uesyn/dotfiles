{ lib, fetchurl, runCommand, nodejs_27 }:
let
  version = (builtins.fromJSON (builtins.readFile ./package.json)).dependencies.pdfjs-dist;
  pdfjs = fetchurl {
    url = "https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-${version}.tgz";
    hash = "sha256-dGGu/NJ8TvDddvnKV2DwlGbraz+TRDJnDBITLns9b6o=";
  };
  plugin = lib.fileset.toSource {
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
      ./diff-context.ts
      ./diff-lines.tsx
      ./drag.ts
      ./file-section.tsx
      ./file-tree.tsx
      ./legacy.ts
      ./load.ts
      ./media.tsx
      ./messages.ts
      ./package.json
      ./patch.ts
      ./plugin.json
      ./plugin.ts
      ./prepare-pdf.mjs
      ./region.ts
      ./send.ts
      ./sent-row.tsx
      ./server.ts
      ./source-tree.tsx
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
  };
in
runCommand "threads" { } ''
  mkdir -p "$out/node_modules/pdfjs-dist"
  cp -r ${plugin}/. "$out/"
  tar -xzf ${pdfjs} -C "$out/node_modules/pdfjs-dist" --strip-components=1 \
    package/package.json package/LICENSE package/build/pdf.mjs package/build/pdf.worker.mjs \
    package/wasm/jbig2_nowasm_fallback.js package/wasm/openjpeg_nowasm_fallback.js \
    --wildcards "package/wasm/LICENSE*"
  ${lib.getExe nodejs_27} "$out/prepare-pdf.mjs"
''
