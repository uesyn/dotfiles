{ lib, stdenvNoCC, importNpmLock, nodejs_27 }:
let
  source = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./contract.ts
      ./manager.ts
      ./messages.ts
      ./network
      ./package.json
      ./plugin.json
      ./plugin.ts
      ./README.md
      ./server-connector.ts
      ./server.ts
      ./src
      ./target-contract.ts
      ./targets.ts
      ./web.module.css
      ./web.tsx
      ./worker-connections.ts
      ./worker.ts
    ];
  };
  modules = importNpmLock.buildNodeModules {
    npmRoot = ./.;
    nodejs = nodejs_27;
    derivationArgs = {
      npmRebuildFlags = [ "--ignore-scripts" ];
      dontPatchELF = true;
      dontStrip = true;
    };
  };
in
stdenvNoCC.mkDerivation {
  pname = "pi-roam-gondolin-machine";
  version = "0.1.0";
  dontUnpack = true;
  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    cp -r ${source}/. "$out/"
    ln -s ${modules}/node_modules "$out/node_modules"
    runHook postInstall
  '';
  meta = {
    description = "Experimental Gondolin machine plugin for Pi Roam";
    platforms = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
  };
}
