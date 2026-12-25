{ config, lib, pkgs, ... }:
let
  cfg = config.dotfiles.pi-roam.view-shortcuts;
  defaults = builtins.fromJSON (builtins.readFile ./settings.json);
  iconType = lib.types.nullOr (lib.types.strMatching ".*[^[:space:]].*");
  parts = map (item: item.part) cfg.items;
in
{
  options.dotfiles.pi-roam.view-shortcuts = {
    enable = lib.mkEnableOption "Pi Roam view shortcuts" // { default = true; };
    showOnMobile = lib.mkOption {
      type = lib.types.bool;
      default = defaults.showOnMobile;
      description = "Show shortcuts on narrow screens using Pi Roam's mobile layout.";
    };
    showIcons = lib.mkOption {
      type = lib.types.bool;
      default = defaults.showIcons;
      description = "Show the view icon or its configured replacement.";
    };
    showLabels = lib.mkOption {
      type = lib.types.bool;
      default = defaults.showLabels;
      description = "Show the localized menu label next to each icon.";
    };
    defaultIcons = lib.mkOption {
      type = lib.types.attrsOf iconType;
      default = defaults.defaultIcons;
      description = "Default text or emoji by side part ID. Null restores the view's native icon.";
    };
    items = lib.mkOption {
      default = defaults.items;
      description = "Ordered shortcuts, or null for all menu views in registry order.";
      type = lib.types.nullOr (lib.types.listOf (lib.types.submodule {
        options = {
          part = lib.mkOption {
            type = lib.types.nonEmptyStr;
            description = "Session side part ID, e.g. pi.files.pane.";
          };
          icon = lib.mkOption {
            type = iconType;
            default = null;
            description = "Text or emoji instead of the view's own icon.";
          };
        };
      }));
    };
  };

  config = lib.mkIf (config.dotfiles.pi-roam.enable && cfg.enable) {
    assertions = [
      {
        assertion = cfg.showIcons || cfg.showLabels;
        message = "Pi Roam view shortcuts require icons or labels.";
      }
      {
        assertion = cfg.items == null || lib.unique parts == parts;
        message = "Pi Roam view shortcut part IDs must be unique.";
      }
    ];
    xdg.configFile."pi/plugins/local.view-shortcuts".source = pkgs.callPackage ./package.nix {
      settings = { inherit (cfg) items showOnMobile showIcons showLabels defaultIcons; };
    };
  };
}
