{ config, lib, pkgs, ... }:
let
  cfg = config.dotfiles.pi-roam;
in
{
  options.dotfiles.pi-roam.enable = lib.mkEnableOption "the experimental npm-based Pi Roam package" // {
    default = true;
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ (pkgs.callPackage ./package.nix { }) ];
  };
}
