{ config, lib, ... }:
{
  dotfiles.pi-roam.settings.kinds = {
    "pi.sessions.defaults".value.shared = false;
    "local.studio.defaults" = lib.mkIf config.dotfiles.pi-roam.studio.enable {
      value = {
        sidebar = {
          width = 260;
          collapsed = false;
          lowerHeight = 44;
        };
        sessions = {
          showBranches = true;
          createAction = "local.worktree-session.new-session";
          deleteAction = "local.worktree-session.delete-session";
        };
        # Leave Filer, review and floating destinations to the mounted views.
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
