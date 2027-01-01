{
  lib,
  stdenvNoCC,
  nodejs_27,
  nodejs_24,
  importNpmLock,
  fetchurl,
  jq,
  piSrc,
  piEnvDaemons,
}:
let
  src = piSrc.outPath;
  sourceRev = piSrc.shortRev or piSrc.dirtyShortRev or "local";
  # Upstream identifies a build by its commit's UTC minute. Only use locked
  # commit metadata, never the build clock or a local directory's mtime.
  buildJson = builtins.toJSON { build = builtins.substring 0 12 piSrc.lastModifiedDate; };
  inherit (lib.importJSON (src + "/nix/model-catalog.json")) revision;
  catalog = fetchurl {
    name = "pi-model-catalog.json";
    url = "https://pi.dev/api/models/revisions/${revision}?types=chat,image,classifier";
    sha256 = lib.removePrefix "sha256-" revision;
  };
in
stdenvNoCC.mkDerivation {
  pname = "pi-roam-unwrapped";
  version = "${(lib.importJSON (src + "/apps/roam/package.json")).version}-${sourceRev}";
  inherit src;
  npmDeps = importNpmLock { npmRoot = src; };
  npmRebuildFlags = [ "--ignore-scripts" ];
  nativeBuildInputs = [
    nodejs_27
    importNpmLock.npmConfigHook
    jq
  ];
  buildPhase = ''
    runHook preBuild
    node packages/ai/scripts/hydrate-model-catalog.ts ${catalog}
    cp -r ${piEnvDaemons} packages/env/bin

    # release-local creates a second, production-only lock for npm ci. Give it
    # the offline tarballs from importNpmLock but keep workspace links relative.
    jq --slurpfile offline "$npmDeps/package-lock.json" '
      .packages |= with_entries(
        if .value.link or (.value.resolved == null) then .
        else .value.resolved = $offline[0].packages[.key].resolved end
      )' package-lock.json > release-lock.json
    mv release-lock.json package-lock.json
    # Upstream expects npm 11's array from `pack --json`. Select only its CLI
    # for the release, keeping Node 27 for the build and upstream code intact.
    mkdir -p "$TMPDIR/release-tools"
    ln -s ${nodejs_24}/bin/npm "$TMPDIR/release-tools/npm"
    PATH="$TMPDIR/release-tools:$PATH" node apps/roam/scripts/release-local.ts --out "$TMPDIR/release" --skip-test
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    mv "$TMPDIR/release/install/node_modules" "$out/"
    # npm's hidden lock would retain the build-time tarballs in the closure.
    rm -f "$out/node_modules/.package-lock.json"
    ${lib.optionalString (piSrc ? rev && piSrc ? lastModifiedDate) ''
      echo '${buildJson}' > "$out/node_modules/@earendil-works/pi-roam/build.json"
    ''}
    # The release script requires real binaries when packing. Share the exact
    # originals at runtime instead of keeping another copy in node_modules.
    bin="$out/node_modules/@earendil-works/pi-env/bin"
    rm -r "$bin"
    ln -s ${piEnvDaemons} "$bin"
    runHook postInstall
  '';
}
