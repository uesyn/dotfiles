{ config, lib, pkgs, ... }:
let
  cfg = config.dotfiles.pi-roam;
in
{
  imports = [ ./plugins/view-shortcuts ];

  options.dotfiles.pi-roam.enable = lib.mkEnableOption "the experimental npm-based Pi Roam package" // {
    default = true;
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ (pkgs.callPackage ./package.nix { }) ];
    xdg.configFile."pi/plugins/container.machine".source =
      pkgs.callPackage ./plugins/container-machine/package.nix { };
    xdg.configFile."pi/plugins/gondolin.machine".source =
      pkgs.callPackage ./plugins/gondolin-machine/package.nix { };
    xdg.configFile."pi/plugins/local.btw".source =
      pkgs.callPackage ./plugins/btw/package.nix { };
    xdg.configFile."pi/plugins/local.worktrees".source =
      pkgs.callPackage ./plugins/worktrees/package.nix { };
    xdg.configFile."pi/plugins/local.threads".source =
      pkgs.callPackage ./plugins/threads/package.nix { };
    xdg.configFile."pi/plugins/local.github".source =
      pkgs.callPackage ./plugins/github-read/package.nix { };
    xdg.configFile."pi/plugins/local.terminal-dock".source =
      pkgs.callPackage ./plugins/terminal-dock/package.nix { };
  };
}
