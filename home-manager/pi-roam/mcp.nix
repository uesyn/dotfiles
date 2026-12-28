{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.dotfiles.pi-roam;
  json = pkgs.formats.json { };
in
{
  options.dotfiles.pi-roam.mcp.servers = lib.mkOption {
    type = lib.types.attrsOf json.type;
    default = { };
    description = "Global MCP servers for the default Pi. Never put secrets here.";
  };

  config = lib.mkIf (cfg.enable && cfg.mcp.servers != { }) {
    xdg.configFile."pi/server/default/mcp.json".source = json.generate "mcp.json" {
      mcpServers = cfg.mcp.servers;
    };
  };
}
