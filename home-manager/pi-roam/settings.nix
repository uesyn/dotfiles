{ config, lib, ... }:
{
  dotfiles.pi-roam.github-mcp.enable = lib.mkDefault true;

  dotfiles.pi-roam.settings.kinds = {
    "pi.sessions.defaults".value.shared = false;
    "uesyn.notifications.service" = lib.mkIf config.dotfiles.pi-roam.notifications.enable {
      value.subject = lib.mkDefault "https://github.com/uesyn/dotfiles/issues";
    };
    "uesyn.studio.defaults" = lib.mkIf config.dotfiles.pi-roam.studio.enable {
      value = {
        sidebar = {
          width = 260;
          collapsed = false;
          lowerHeight = 44;
        };
        sessions.showBranches = true;
        # Use Studio’s own Explorer, Changes and Btw defaults.
        layout = {
          below = [ "pi.debug.session-info" ];
          bottom = [ "pi.terminals.pane" ];
        };
        # Omitting a group retains its old policy in Global. Clear the previous
        # hard-coded shortcuts so the app can follow plugin switches instead.
        activityBar = { };
        icons = { };
      };
    };
  };
}
