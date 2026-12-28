{
  lib,
  runCommand,
  fetchurl,
  nodejs_27,
}:
let
  manifest = builtins.fromJSON (builtins.readFile ./package.json);
  version = manifest.devDependencies.pdfjs-dist;
  pdfjs = fetchurl {
    url = "https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-${version}.tgz";
    hash = "sha256-dGGu/NJ8TvDddvnKV2DwlGbraz+TRDJnDBITLns9b6o=";
  };
  # Only direct source files, not tests, local node_modules or generated assets.
  sources =
    name:
    let
      dir = ./. + "/${name}";
      entries = builtins.readDir dir;
    in
    lib.fileset.unions (
      lib.mapAttrsToList (file: _: dir + "/${file}") (
        lib.filterAttrs (
          file: kind:
          kind == "regular"
          && (
            file == "plugin.json"
            || lib.any (suffix: lib.hasSuffix suffix file) [
              ".ts"
              ".tsx"
              ".css"
              ".md"
            ]
          )
        ) entries
      )
    );
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions (
      [
        ./README.md
        ./LICENSE
        ./plugins/studio/LICENSE
        ./plugins/studio/NOTICE
        ./plugins/studio/provenance.json
        ./docs
      ]
      ++ map sources (manifest.chord.plugins ++ [ "review-sdk" ])
    );
  };
in
runCommand "${manifest.name}-${manifest.version}" { } ''
  mkdir -p "$out" node_modules/pdfjs-dist
  cp -r ${src}/. "$out/"
  cat > "$out/package.json" <<'JSON'
  ${builtins.toJSON (
    removeAttrs manifest [
      "scripts"
      "devDependencies"
    ]
  )}
  JSON
  tar -xzf ${pdfjs} -C node_modules/pdfjs-dist --strip-components=1 \
    package/package.json package/LICENSE package/build/pdf.mjs package/build/pdf.worker.mjs \
    package/wasm/jbig2_nowasm_fallback.js package/wasm/openjpeg_nowasm_fallback.js \
    --wildcards 'package/wasm/LICENSE*'
  cp ${./review-sdk/prepare-pdf.mjs} prepare-pdf.mjs
  ${lib.getExe nodejs_27} prepare-pdf.mjs
  chmod u+w "$out/review-sdk"
  cp -r generated "$out/review-sdk/"
''
