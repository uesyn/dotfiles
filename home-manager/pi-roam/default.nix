{
  config,
  lib,
  pkgs,
  ...
}:
let
  json = pkgs.formats.json { };
  cfg = config.dotfiles.pi-roam;
  reviewPlugin =
    name: extra:
    pkgs.callPackage ./plugins/review-package.nix {
      inherit name;
      media = name == "viewers";
      src = lib.fileset.toSource {
        root = ./plugins + "/${name}";
        fileset = lib.fileset.unions (
          [
            (./plugins + "/${name}/package.json")
            (./plugins + "/${name}/plugin.json")
            (./plugins + "/${name}/plugin.ts")
            (./plugins + "/${name}/web.tsx")
            (./plugins + "/${name}/README.md")
          ]
          ++ extra
        );
      };
    };
in
{
  imports = [ ./settings.nix ];

  options.dotfiles.pi-roam.enable =
    lib.mkEnableOption "the experimental npm-based Pi Roam package"
    // {
      default = true;
    };

  options.dotfiles.pi-roam.studio.enable = lib.mkEnableOption "the Studio app" // {
    default = true;
  };

  options.dotfiles.pi-roam.settings = lib.mkOption {
    type = lib.types.attrsOf json.type;
    default = { };
    description = "Read-only pi.json for the default Pi. Never put secrets here.";
  };

  config = lib.mkIf cfg.enable {
    xdg.configFile."pi/server/default/pi.json".source = json.generate "pi.json" cfg.settings;
    home.packages = [ (pkgs.callPackage ./package.nix { }) ];
    xdg.configFile."pi/plugins/container.machine".source =
      pkgs.callPackage ./plugins/container-machine/package.nix
        { };
    xdg.configFile."pi/plugins/gondolin.machine".source =
      pkgs.callPackage ./plugins/gondolin-machine/package.nix
        { };
    xdg.configFile."pi/plugins/local.btw".source = pkgs.callPackage ./plugins/btw/package.nix { };
    xdg.configFile."pi/plugins/local.studio" = lib.mkIf cfg.studio.enable {
      source = pkgs.callPackage ./plugins/studio/package.nix { };
    };
    xdg.configFile."pi/plugins/local.worktrees".source =
      pkgs.callPackage ./plugins/worktrees/package.nix
        { };
    xdg.configFile."pi/plugins/local.explorer".source = reviewPlugin "explorer" [ ];
    xdg.configFile."pi/plugins/local.changes".source = reviewPlugin "changes" [
      ./plugins/changes/changes.module.css
    ];
    xdg.configFile."pi/plugins/local.viewers".source = reviewPlugin "viewers" [
      ./plugins/viewers/ANNOTATIONS.md
      ./plugins/viewers/annotations.tsx
      ./plugins/viewers/route.ts
      ./plugins/viewers/viewer.module.css
    ];
    xdg.configFile."pi/plugins/local.threads".source =
      pkgs.callPackage ./plugins/threads/package.nix
        { };
    xdg.configFile."pi/plugins/local.github".source =
      pkgs.callPackage ./plugins/github-read/package.nix
        { };
  };
}
