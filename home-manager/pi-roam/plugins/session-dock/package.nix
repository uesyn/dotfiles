{ lib, runCommand, settings }:
let
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./icons.ts
      ./dock.module.css
      ./toolbar.tsx
      ./settings.ts
      ./package.json
      ./plugin.json
      ./plugin.ts
      ./README.md
      ./shortcuts.module.css
      ./shortcuts.ts
      ./web.tsx
    ];
  };
in
runCommand "pi-session-dock" { settingsJSON = builtins.toJSON settings; } ''
  mkdir -p "$out"
  cp ${src}/* "$out/"
  printf '%s\n' "$settingsJSON" > "$out/settings.json"
''
