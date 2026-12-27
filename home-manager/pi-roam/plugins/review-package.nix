{
  lib,
  runCommand,
  name,
  src,
  media ? false,
  fetchurl,
  nodejs_27,
}:
let
  version = (builtins.fromJSON (builtins.readFile ./viewers/package.json)).dependencies.pdfjs-dist;
  pdfjs = fetchurl {
    url = "https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-${version}.tgz";
    hash = "sha256-dGGu/NJ8TvDddvnKV2DwlGbraz+TRDJnDBITLns9b6o=";
  };
  # Each plugin is bundled in isolation. Include a real copy of the shared
  # package inside each root, not a symlink escaping the plugin sandbox.
  kit = lib.fileset.toSource {
    root = ./review-kit;
    fileset = lib.fileset.unions (
      [
        ./review-kit/annotations.ts
        ./review-kit/contract.web.ts
        ./review-kit/conversation.ts
        ./review-kit/diff-context.ts
        ./review-kit/diff-lines.tsx
        ./review-kit/drag.ts
        ./review-kit/lines.css
        ./review-kit/patch.ts
        ./review-kit/word-diff.ts
        ./review-kit/media.ts
        ./review-kit/load.ts
        ./review-kit/package.json
        ./review-kit/range.ts
        ./review-kit/source-tree.tsx
        ./review-kit/tree.css
        ./review-kit/tree.ts
        ./review-kit/turns.ts
      ]
      ++ lib.optionals media [
        ./review-kit/media-surface.tsx
        ./review-kit/media.css
        ./review-kit/region.ts
        ./review-kit/prepare-pdf.mjs
      ]
    );
  };
in
assert
  !media
  ||
    (builtins.fromJSON (builtins.readFile ./threads/package.json)).dependencies.pdfjs-dist == version;
runCommand name { } ''
  mkdir -p "$out/node_modules/pi-review-kit"
  cp -r ${kit}/. "$out/node_modules/pi-review-kit/"
  cp -r ${src}/. "$out/"
  ${lib.optionalString media ''
    mkdir -p "$out/node_modules/pdfjs-dist"
    tar -xzf ${pdfjs} -C "$out/node_modules/pdfjs-dist" --strip-components=1 \
      package/package.json package/LICENSE package/build/pdf.mjs package/build/pdf.worker.mjs \
      package/wasm/jbig2_nowasm_fallback.js package/wasm/openjpeg_nowasm_fallback.js \
      --wildcards "package/wasm/LICENSE*"
    ${lib.getExe nodejs_27} "$out/node_modules/pi-review-kit/prepare-pdf.mjs"
  ''}
''
