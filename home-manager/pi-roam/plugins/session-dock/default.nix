{
  config,
  lib,
  pkgs,
  ...
}:
let
  dock = config.dotfiles.pi-roam.session-dock;
  cfg = dock.shortcuts;
  initial = builtins.fromJSON (builtins.readFile ../../session-dock.json);
  defaults = initial.shortcuts;
  panel = name: size: min: max: {
    enable = lib.mkEnableOption "the ${name} session dock" // {
      default = true;
    };
    items = lib.mkOption {
      type = lib.types.listOf (lib.types.enum (initial.right.items ++ initial.bottom.items));
      default = initial.${name}.items;
      description = "Ordered tabs for the ${name} dock, or an empty list to omit it.";
    };
    ${size} = lib.mkOption {
      type = lib.types.ints.between min max;
      default = initial.${name}.${size};
      description = "Initial and reset size as a percentage of the session frame.";
    };
  };
  active = p: lib.optionals p.enable p.items;
  assigned = active dock.right ++ active dock.bottom;
  iconType = lib.types.nullOr (lib.types.strMatching ".*[^[:space:]].*");
  parts = map (item: item.part) cfg.items;
in
{
  imports = map (
    name:
    lib.mkRenamedOptionModule
      [ "dotfiles" "pi-roam" "view-shortcuts" name ]
      [ "dotfiles" "pi-roam" "session-dock" "shortcuts" name ]
  ) (builtins.attrNames defaults);

  options.dotfiles.pi-roam.session-dock = {
    enable = lib.mkEnableOption "Pi Roam session docks and shortcuts" // {
      default = true;
    };
    right = panel "right" "defaultWidth" 25 65;
    bottom = panel "bottom" "defaultHeight" 16 70;
    shortcuts = {
      enable = lib.mkEnableOption "Pi Roam view shortcuts" // {
        default = true;
      };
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
        type = lib.types.nullOr (
          lib.types.listOf (
            lib.types.submodule {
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
            }
          )
        );
      };
    };
  };

  config = lib.mkIf (config.dotfiles.pi-roam.enable && dock.enable) {
    assertions = [
      {
        assertion = lib.unique assigned == assigned;
        message = "Each view may appear only once across enabled Pi Roam docks.";
      }
      {
        assertion = !cfg.enable || cfg.showIcons || cfg.showLabels;
        message = "Pi Roam view shortcuts require icons or labels.";
      }
      {
        assertion = cfg.items == null || lib.unique parts == parts;
        message = "Pi Roam view shortcut part IDs must be unique.";
      }
    ];
    xdg.configFile."pi/plugins/local.session-dock".source = pkgs.callPackage ./package.nix { };
    dotfiles.pi-roam.settings.kinds."local.session-dock.settings".value = {
      rightEnabled = dock.right.enable;
      bottomEnabled = dock.bottom.enable;
      rightItems = dock.right.items;
      bottomItems = dock.bottom.items;
      rightWidth = dock.right.defaultWidth;
      bottomHeight = dock.bottom.defaultHeight;
      shortcutsEnabled = cfg.enable;
      shortcutItems = cfg.items;
      inherit (cfg)
        showIcons
        showLabels
        showOnMobile
        defaultIcons
        ;
    };
  };
}
