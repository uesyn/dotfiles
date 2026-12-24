{
  lib,
  stdenvNoCC,
  importNpmLock,
  nodejs_27,
  makeWrapper,
}:
let
  manifest = builtins.fromJSON (builtins.readFile ./package.json);
  modules = importNpmLock.buildNodeModules {
    npmRoot = ./.;
    nodejs = nodejs_27;
    derivationArgs = {
      # The published Coding and Sessions plugins are bundled from source at server startup.
      postInstall = ''
        coding="$out/node_modules/@earendil-works/pi-roam/plugins/coding"
        patch --fuzz=0 -d "$coding" -p1 < ${./worktrees/coding.patch}
        sessions="$out/node_modules/@earendil-works/pi-roam/plugins/sessions"
        patch --fuzz=0 -d "$sessions" -p1 < ${./worktrees/sessions.patch}
        cp ${./worktrees}/worktree*.ts ${./worktrees}/worktree*.tsx "$sessions/"
      '';
      npmRebuildFlags = [ "--ignore-scripts" ];
      # Preserve the released daemons byte-for-byte, including the remote one.
      dontPatchELF = true;
      dontStrip = true;
    };
  };
in
stdenvNoCC.mkDerivation {
  pname = "pi-roam";
  version = manifest.dependencies."@earendil-works/pi-roam";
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
      --add-flags "${modules}/node_modules/@earendil-works/pi-roam/dist/pi-roam.js"
    runHook postInstall
  '';
  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    "$out/lib/node/bin/node" --input-type=module <<'JS'
    import { execFileSync } from "node:child_process";
    import { nodeNpm } from "${modules}/node_modules/@earendil-works/pi-roam/dist/src/plugin-sources/commands.js";
    const npm = nodeNpm();
    if (npm === undefined) throw new Error("Pi Roam cannot find npm next to Node");
    execFileSync(npm[0], [...npm.slice(1), "--version"], { stdio: "inherit" });
    JS
    runHook postInstallCheck
  '';
  meta = {
    description = "Pi Roam from its pinned npm release";
    platforms = [
      "x86_64-linux"
      "aarch64-linux"
      "aarch64-darwin"
    ];
    mainProgram = "pi-roam";
  };
}
