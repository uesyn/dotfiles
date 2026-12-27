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
        sessions.showBranches = true;
        layout = {
          filer = "pi.files.pane";
          center = [ ];
          right = [ "pi.vcs.changes" ];
          below = [ ];
          bottom = [ "pi.terminals.pane" ];
        };
        activityBar = {
          order = [
            "pi.files.pane"
            "pi.vcs.changes"
            "pi.terminals.pane"
            "local.worktrees.worktrees"
          ];
          hidden = [ ];
        };
        icons = {
          "pi.files.pane" = "folder";
          "pi.vcs.changes" = "branch";
          "local.worktrees.worktrees" = "columns";
        };
      };
    };
  };
}
