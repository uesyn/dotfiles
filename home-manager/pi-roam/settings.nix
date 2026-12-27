{ config, lib, ... }:
let
  workbench = config.dotfiles.pi-roam.review-workbench.enable;
  files = if workbench then "local.explorer.tree" else "pi.files.pane";
  changes = if workbench then "local.changes.navigator" else "pi.vcs.changes";
in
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
          createAction = "local.worktrees.new-session";
          deleteAction = "local.worktrees.delete-session";
        };
        layout = {
          filer = files;
          center = [ ];
          right = [ changes ];
          below = [ "pi.debug.session-info" ];
          bottom = [ "pi.terminals.pane" ];
        };
        activityBar = {
          order = [
            files
            changes
            "pi.terminals.pane"
            "local.worktrees.worktrees"
          ];
          hidden = lib.optionals workbench [
            "pi.files.pane"
            "pi.vcs.changes"
          ];
        };
        icons = {
          ${files} = "folder";
          ${changes} = "branch";
          "local.worktrees.worktrees" = "columns";
        };
      };
    };
  };
}
