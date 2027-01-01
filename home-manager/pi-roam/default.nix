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
in
{
  imports = [
    ./settings.nix
    ./mcp.nix
    ./github-mcp.nix
  ];

  options.dotfiles.pi-roam.enable =
    lib.mkEnableOption "the experimental source-built Pi Roam package"
    // {
      default = true;
    };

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
    xdg.configFile."pi/plugins/uesyn.notifications" = {
      source = pkgs.callPackage ./plugins/notifications/package.nix { };
    };
    xdg.configFile."pi/plugins/uesyn.location-picker".source =
      pkgs.callPackage ./plugins/location-picker/package.nix
        { };
    xdg.configFile."pi/plugins/studio-suite" = {
      source = pkgs.callPackage ./plugins/studio/package.nix { };
    };
  };
}
