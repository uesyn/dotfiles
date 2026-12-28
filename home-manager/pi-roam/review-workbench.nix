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
  options.dotfiles.pi-roam.review-workbench.enable =
    lib.mkEnableOption "the pi-roam-review-workbench package (Explorer, Changes, Viewers and Threads)"
    // {
      default = true;
    };

  config = lib.mkIf (roam.enable && roam.review-workbench.enable && !roam.studio.suite) {
    xdg.configFile."pi/plugins/review-workbench".source =
      pkgs.callPackage ./plugins/studio/review-workbench.nix
        { };
  };
}
