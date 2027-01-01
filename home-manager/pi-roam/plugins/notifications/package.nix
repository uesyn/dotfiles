{
  lib,
  stdenvNoCC,
  importNpmLock,
  nodejs_27,
}:
let
  source = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./contract.ts
      ./delivery.ts
      ./messages.ts
      ./package.json
      ./plugin.json
      ./plugin.ts
      ./pairing.ts
      ./policy.ts
      ./push.ts
      ./README.md
      ./server.ts
      ./settings.ts
      ./store.ts
      ./sw.ts
      ./web.tsx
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
  pname = "pi-roam-notifications";
  version = "0.1.0";
  dontUnpack = true;
  installPhase = ''
    mkdir -p "$out"
    cp -r ${source}/. "$out/"
    cp -r ${modules}/node_modules "$out/node_modules"
  '';
}
