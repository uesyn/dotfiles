{
  config,
  lib,
  pkgs,
  ...
}:
let
  roam = config.dotfiles.pi-roam;
in
{
  options.dotfiles.pi-roam.review.enable =
    lib.mkEnableOption "the pi-roam-review-workbench package (Explorer, Changes, Viewers and Threads)"
    // {
      default = true;
    };

  config = lib.mkIf (roam.enable && roam.review.enable) {
    xdg.configFile."pi/plugins/review".source = pkgs.callPackage ./package.nix { };
  };
}
