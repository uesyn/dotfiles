{
  config,
  lib,
  pkgs,
  ...
}:
let
  json = pkgs.formats.json { };
  cfg = config.dotfiles.pi-roam;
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

  options.dotfiles.pi-roam.studio.startApp = lib.mkOption {
    type = lib.types.bool;
    default = true;
    description = "Set Studio as the default Pi's shared Start app when an owner loads a page. Disable for manual selection in Preferences.";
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
    xdg.configFile."pi/server/default/plugins/local.studio-start" =
      lib.mkIf (cfg.studio.enable && cfg.studio.startApp)
        {
          source = ./plugins/studio-start;
        };
    xdg.configFile."pi/plugins/local.worktrees".source =
      pkgs.callPackage ./plugins/worktrees/package.nix
        { };
    xdg.configFile."pi/plugins/local.threads".source =
      pkgs.callPackage ./plugins/threads/package.nix
        { };
    xdg.configFile."pi/plugins/local.github".source =
      pkgs.callPackage ./plugins/github-read/package.nix
        { };
  };
}
