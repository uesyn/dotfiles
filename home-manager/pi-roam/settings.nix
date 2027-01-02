{ lib, ... }:
{
  dotfiles.pi-roam.github-mcp.enable = lib.mkDefault true;

  dotfiles.pi-roam.settings.kinds = {
    "pi.sessions.defaults".value.shared = false;
    "uesyn.notifications.service" = {
      value.subject = lib.mkDefault "https://github.com/uesyn/dotfiles/issues";
    };
    "uesyn.studio.defaults" = {
      value = {
        sidebar = {
          width = 260;
          collapsed = false;
        };
        sessions.showBranches = true;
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
