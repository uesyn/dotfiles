{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.dotfiles.pi-roam.github-mcp;
  hosts = lib.unique (map lib.toLower cfg.hosts);
  mkServer =
    host:
    let
      # Keep aliases stable, distinct and within Pi's 30-character limit.
      slug = lib.replaceStrings [ "." "-" ] [ "_" "_" ] host;
      name = "gh_${builtins.substring 0 18 slug}_${
        builtins.substring 0 8 (builtins.hashString "sha256" host)
      }";
      wrapper = pkgs.writeShellApplication {
        inherit name;
        text = ''
          host=${lib.escapeShellArg host}
          # An inherited CLI token can override the account selected by --hostname.
          unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN
          token="$(${lib.getExe config.programs.gh.package} auth token --hostname "$host")"
          test -n "$token"
          export GITHUB_PERSONAL_ACCESS_TOKEN="$token"
          exec ${lib.getExe pkgs.github-mcp-server} stdio --gh-host "https://$host" ${lib.optionalString cfg.readOnly "--read-only"}
        '';
      };
    in
    lib.nameValuePair name {
      command = lib.getExe wrapper;
      args = [ ];
    };
in
{
  options.dotfiles.pi-roam.github-mcp = {
    enable = lib.mkEnableOption "global GitHub MCP servers";
    hosts = lib.mkOption {
      type = lib.types.listOf (
        lib.types.strMatching "[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*"
      );
      default = [ ];
      description = "GitHub hostnames without a scheme or path. These names enter the Nix store.";
    };
    readOnly = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Disable write tools on every GitHub MCP server.";
    };
  };

  config = lib.mkIf cfg.enable {
    dotfiles.pi-roam.mcp.servers = builtins.listToAttrs (map mkServer hosts);
  };
}
