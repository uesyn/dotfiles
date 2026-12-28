# Keep the original flat Chord folder names for existing standalone installations.
{
  lib,
  callPackage,
  runCommand,
}:
let
  suite = callPackage ./package.nix { };
  manifest = builtins.fromJSON (builtins.readFile ./package.json);
  names = [
    "explorer"
    "changes"
    "viewers"
    "threads"
  ];
  package = {
    name = "pi-roam-review-workbench";
    inherit (manifest)
      type
      version
      engines
      license
      keywords
      peerDependencies
      ;
    chord.plugins = names;
    exports = lib.mapAttrs (
      _: path: lib.replaceStrings [ "./plugins/" ] [ "./" ] path
    ) manifest.exports;
  };
in
runCommand "${package.name}-${package.version}" { } ''
  mkdir -p "$out"
  cp ${./docs/review-workbench.md} "$out/README.md"
  cat > "$out/package.json" <<'JSON'
  ${builtins.toJSON package}
  JSON
  cp -r ${suite}/{review-sdk,LICENSE} "$out/"
  for name in ${lib.concatStringsSep " " names}; do
    cp -r "${suite}/plugins/$name" "$out/"
    chmod u+w "$out/$name"
    find "$out/$name" -type f -exec sed -i 's|\.\./\.\./review-sdk/|../review-sdk/|g' {} +
  done
''
