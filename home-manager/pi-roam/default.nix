{
  config,
  inputs,
  lib,
  pkgs,
  ...
}:
let
  json = pkgs.formats.json { };
  cfg = config.dotfiles.pi-roam;
  suite = cfg.studio.suite;

in
{
  imports = [
    ./settings.nix
    ./mcp.nix
    ./github-mcp.nix
    ./review-workbench.nix
  ];

  options.dotfiles.pi-roam.enable =
    lib.mkEnableOption "the experimental source-built Pi Roam package"
    // {
      default = true;
    };

  options.dotfiles.pi-roam.notifications.enable =
    lib.mkEnableOption "experimental Pi Roam Web Push notifications";

  options.dotfiles.pi-roam.studio.enable = lib.mkEnableOption "the Studio app" // {
    default = true;
  };

  options.dotfiles.pi-roam.studio.suite =
    lib.mkEnableOption "one Studio Suite installation instead of separate plugin directories";

  options.dotfiles.pi-roam.settings = lib.mkOption {
    type = lib.types.attrsOf json.type;
    default = { };
    description = "Read-only pi.json for the default Pi. Never put secrets here.";
  };

  config = lib.mkIf cfg.enable {
    xdg.configFile."pi/server/default/pi.json".source = json.generate "pi.json" cfg.settings;
    home.packages = [ (pkgs.callPackage ./package.nix { piSrc = inputs.pi-src; }) ];
    xdg.configFile."pi/plugins/uesyn.container-machine".source =
      pkgs.callPackage ./plugins/container-machine/package.nix
        { };
    xdg.configFile."pi/plugins/uesyn.gondolin-machine".source =
      pkgs.callPackage ./plugins/gondolin-machine/package.nix
        { };
    assertions = [
      {
        assertion = !suite || cfg.studio.enable;
        message = "Studio Suite requires studio.enable.";
      }
      {
        assertion = !cfg.studio.enable || cfg.review-workbench.enable;
        message = "Studio requires review-workbench.enable (Explorer, Changes, Viewers and Threads).";
      }
    ];
    xdg.configFile."pi/plugins/uesyn.notifications" = lib.mkIf cfg.notifications.enable {
      source = pkgs.callPackage ./plugins/notifications/package.nix { };
    };
    xdg.configFile."pi/plugins/studio-suite" = lib.mkIf suite {
      source = pkgs.callPackage ./plugins/studio/package.nix { };
    };
    xdg.configFile."pi/plugins/uesyn.btw" = lib.mkIf (!suite) {
      source = pkgs.callPackage ./plugins/studio/plugins/btw/package.nix { };
    };
    xdg.configFile."pi/plugins/uesyn.studio" = lib.mkIf (cfg.studio.enable && !suite) {
      source = pkgs.callPackage ./plugins/studio/plugins/studio/package.nix { };
    };
    xdg.configFile."pi/plugins/uesyn.worktree-session" = lib.mkIf (!suite) {
      source = pkgs.callPackage ./plugins/studio/plugins/worktree-session/package.nix { };
    };
  };
}
