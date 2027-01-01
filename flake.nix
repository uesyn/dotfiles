{
  description = "dotfiles configuration";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    llm-agents.url = "github:numtide/llm-agents.nix";
    home-manager = {
      inputs.nixpkgs.follows = "nixpkgs";
      url = "github:nix-community/home-manager";
    };
    pi-src = {
      url = "github:earendil-works/pi/main";
      flake = false;
    };
    pstack-claude = {
      url = "github:michael-denyer/pstack-claude";
      flake = false;
    };
    kubebuilder = {
      url = "github:kubernetes-sigs/kubebuilder/v4.16.0";
      flake = false;
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      home-manager,
      llm-agents,
      ...
    }@inputs:
    let
      lib = {
        # The official server's upstream repository is on public GitHub.
        publicGitHubHost =
          system:
          let
            homepage = nixpkgs.legacyPackages.${system}.github-mcp-server.meta.homepage;
          in
          builtins.head (builtins.match "https://([^/]+)/github/github-mcp-server/?" homepage);

        forAllSystems = nixpkgs.lib.genAttrs [
          "x86_64-linux"
          "aarch64-linux"
          "aarch64-darwin"
        ];
      };

      # The workstation configuration. The standalone `home-manager` CLI only
      # looks up the top-level `homeConfigurations.<user>`, and the user name
      # (like `dotfiles.username`) comes from the environment, so both the CLI
      # and the switch need `--impure`.
      homeConfiguration =
        system:
        home-manager.lib.homeManagerConfiguration {
          pkgs = nixpkgs.legacyPackages.${system};
          modules = [
            self.homeManagerModules.default
            {
              dotfiles.pi-roam.github-mcp.hosts = [ (lib.publicGitHubHost system) ];
              dotfiles.pi.extensions.confluence-readonly.enable = false;
              dotfiles.pi.extensions.bash-sandbox.enable = false;
              dotfiles.pi.gondolinSandbox = {
                enable = true;
                config = {
                  mounts = [
                    {
                      path = "~/src";
                      readonly = false;
                    }
                  ];
                  network = {
                    enabled = true;
                    http = {
                      allowedHosts = [ "*" ];
                      allowedInternalHosts = [ "*" ];
                      blockInternalRanges = false;
                      allowWebSockets = true;
                    };
                  };
                };
              };
            }
          ];
        };
    in
    {
      inherit lib;

      homeManagerModules = {
        default = import ./home-manager self;
      };

      homeConfigurations = lib.forAllSystems (system: {
        ${builtins.getEnv "USER"} = homeConfiguration system;
      });

      formatter = lib.forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt-tree);

      packages = lib.forAllSystems (system: {
        # `nix run .#home-manager` uses the CLI revision this flake pins, so the
        # command and the module library cannot drift apart.
        home-manager = home-manager.packages.${system}.home-manager;
        homeConfigurations = {
          ${builtins.getEnv "USER"} = homeConfiguration system;
        };
        pi-env-daemons =
          nixpkgs.legacyPackages.${system}.callPackage ./home-manager/pi-roam/pi-env-daemons.nix
            { };
        pi-roam = nixpkgs.legacyPackages.${system}.callPackage ./home-manager/pi-roam/package.nix {
          piSrc = inputs.pi-src;
          piEnvDaemons = self.packages.${system}.pi-env-daemons;
        };
        pi-roam-unwrapped = self.packages.${system}.pi-roam.unwrapped;
        pi-roam-studio =
          nixpkgs.legacyPackages.${system}.callPackage ./home-manager/pi-roam/plugins/studio/package.nix
            { };
        pi-roam-location-picker =
          nixpkgs.legacyPackages.${system}.callPackage
            ./home-manager/pi-roam/plugins/location-picker/package.nix
            { };
        pi-roam-notifications =
          nixpkgs.legacyPackages.${system}.callPackage
            ./home-manager/pi-roam/plugins/notifications/package.nix
            { };
        pi-roam-gondolin-machine =
          nixpkgs.legacyPackages.${system}.callPackage
            ./home-manager/pi-roam/plugins/gondolin-machine/package.nix
            { };
      });

      templates = {
        default = {
          path = ./templates;
          description = "dotfiles configuration";
        };
      };
    };
}
