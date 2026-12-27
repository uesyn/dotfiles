{
  lib,
  stdenvNoCC,
  callPackage,
  piSrc,
  piEnvDaemons ? callPackage ./pi-env-daemons.nix { },
  nodejs_27,
  makeWrapper,
}:
let
  unwrapped = callPackage ./unwrapped.nix { inherit piSrc piEnvDaemons; };
  modules = "${unwrapped}/node_modules/@earendil-works";
in
stdenvNoCC.mkDerivation {
  pname = "pi-roam";
  inherit (unwrapped) version;
  passthru.unwrapped = unwrapped;
  dontUnpack = true;
  nativeBuildInputs = [ makeWrapper ];
  # Pi Roam locates npm relative to process.execPath, which resolves symlinks.
  # nixpkgs' nodejs/bin/node links to nodejs-slim, whose tree has no npm.
  # Keep a real Node executable beside the full distribution's npm tree.
  dontPatchELF = true;
  dontStrip = true;
  installPhase = ''
    runHook preInstall
    mkdir -p "$out/bin" "$out/lib/node/bin" "$out/lib/node/lib"
    cp -L ${lib.getExe nodejs_27} "$out/lib/node/bin/node"
    ln -s ${nodejs_27}/lib/node_modules "$out/lib/node/lib/node_modules"
    makeWrapper "$out/lib/node/bin/node" "$out/bin/pi-roam" \
      --add-flags "${modules}/pi-roam/dist/pi-roam.js"
    runHook postInstall
  '';
  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    export HOME="$TMPDIR"
    "$out/bin/pi-roam" --version
    "$out/lib/node/bin/node" --input-type=module <<'JS'
    import { execFileSync } from "node:child_process";
    import { nodeNpm } from "${modules}/pi-roam/dist/src/plugin-sources/commands.js";
    import { piEnvDaemons } from "${modules}/pi-roam/dist/src/daemons.js";
    import { Connection } from "${modules}/pi-env/dist/index.js";
    const daemon = piEnvDaemons().local;
    if (!daemon) throw new Error("Pi Roam cannot find the local pi-env daemon");
    const connection = new Connection({ command: async () => [daemon] });
    try {
      console.log("pi-env", (await connection.info()).version);
    } finally {
      connection.close();
    }
    const npm = nodeNpm();
    if (npm === undefined) throw new Error("Pi Roam cannot find npm next to Node");
    execFileSync(npm[0], [...npm.slice(1), "--version"], { stdio: "inherit" });
    JS
    runHook postInstallCheck
  '';
  meta = {
    description = "Pi Roam built from the pinned upstream checkout";
    platforms = [
      "x86_64-linux"
      "aarch64-linux"
      "aarch64-darwin"
    ];
    mainProgram = "pi-roam";
  };
}
