{ ... }:
{
  # dotfiles.username = "username";
  # dotfiles.homeDirectory = "/home/username";

  # dotfiles.overlays = [];
  # dotfiles.additionalPackages = pkgs: [ pkgs.sl ];

  # dotfiles.go.private = [];

  # dotfiles.git.user = "username";
  # dotfiles.git.email = "email@example.com";
  # Additional patterns appended to the module's default global Git ignores.
  # dotfiles.git.ignores = [ ".custom-ignore" ];

  # Optional signing settings. Unset (null) values are omitted, so existing
  # configuration, including ~/.gitconfig.local, keeps its behavior.
  # dotfiles.git.signing = {
  #   key = "~/.ssh/git_signing.pub";
  #   format = "ssh";
  #   enable = true;
  # };

  # dotfiles.gitCredentialOauth.device = false;
  # dotfiles.gitCredentialOauth.ghHosts = [
  #   { host = "github.com"; }
  #   # Add additional GitHub Enterprise hosts. Override the bundled
  #   # OAuth app with your own by setting the credentials:
  #   # {
  #   #   host = "github.example.com";
  #   #   oauthClientId = "...";
  #   #   oauthClientSecret = "...";
  #   #   # oauthRedirectURL = "https://github.example.com/oauth/callback";
  #   # }
  # ];

  # Inside the nono sandbox, `gh` uses a read-only allowlist
  # (`home-manager/nono/commands/gh.nix`): only the listed subcommands run and
  # everything else — including help for denied commands — is denied. `git`
  # defaults to allow with a small remote-operation deny list
  # (`home-manager/nono/commands/git.nix`), so local work runs freely. Flags
  # belong after the subcommand path (`gh repo list -R owner/repo`,
  # `git log --oneline`); `gh --version`/`--help` and read-only git commands
  # work. These are guardrails: each command is a function of `pkgs`, and
  # replacing one needs `lib.mkForce` on the whole command (a plain definition
  # would shallow-merge and break it). Add a new sandbox under a new key.
  # dotfiles.nono.commandPolicies.commands.git = lib.mkForce (pkgs: { ... });
  # dotfiles.nono.commandPolicies.commands.foo = pkgs: { executable = "${pkgs.foo}/bin/foo"; ... };

  # Paths merged into the generated nono profile. The core policy is kept;
  # these options only append, so the profile can be widened/tightened per
  # machine. The option names mirror nono's JSON schema:
  #   dotfiles.nono.filesystem.read             -> filesystem.read
  #   dotfiles.nono.filesystem.readFile         -> filesystem.read_file
  #   dotfiles.nono.filesystem.allow            -> filesystem.allow
  #   dotfiles.nono.filesystem.allowFile        -> filesystem.allow_file
  #   dotfiles.nono.filesystem.unixSocket       -> filesystem.unix_socket
  #   dotfiles.nono.filesystem.deny             -> filesystem.deny
  #   dotfiles.nono.filesystem.bypassProtection -> filesystem.bypass_protection
  #   dotfiles.nono.commandPolicies.executableDirs
  #                                             -> command_policies.executable_dirs
  #   dotfiles.nono.commandPolicies.commands    -> command_policies.commands
  #                                                (each value is `pkgs: {...}`)
  # `deny` paths must not sit below an allowed parent on Linux or nono refuses
  # to start.
  # dotfiles.nono.filesystem.read = [ "~/.config/foo" ];
  # dotfiles.nono.filesystem.readFile = [ "~/.foo.token" ];
  # dotfiles.nono.filesystem.allow = [ "~/work" ];
  # dotfiles.nono.filesystem.allowFile = [ "~/.foo.rc" ];
  # dotfiles.nono.filesystem.unixSocket = [ "/run/user/1000/bus" ];
  # dotfiles.nono.filesystem.deny = [ "~/.ssh2" ];

  # Stable runtime prefix for the Nix-managed GCC, always enabled on Linux.
  # `gcc` / `cc` / `g++` / `c++` are wrappers around `pkgs.gcc-unwrapped` whose
  # output references `~/.local/nix-runtime` instead of `/nix/store/<hash>` paths,
  # so generated ELF files survive Nix GC and toolchain updates. This replaces
  # `pkgs.gcc` in `home.packages`.
  # dotfiles.buildEssential.libraries = [ pkgs.zlib pkgs.openssl ];

  # mise-managed global tools (written to `~/.config/mise/config.toml`).
  # The `go` and `kubernetes` modules contribute their defaults, so a plain
  # definition here overrides them without `lib.mkForce`.
  # `home-manager switch` runs `mise install` for them.
  # dotfiles.mise.tools = {
  #   node = "lts";
  #   python = [ "3.12" "3.11" ];
  # };

  # Confluence Cloud read-only Pi tool is enabled by default.
  # Set the Cloud ID and use a scoped API token.
  # Set CONFLUENCE_EMAIL and CONFLUENCE_API_TOKEN in the Pi process
  # environment, not in Nix or this public template.
  # dotfiles.pi.confluence.cloudId = "00000000-0000-0000-0000-000000000000";

  # Dotfiles Pi extensions are enabled by default. Uncomment only the entries
  # you want to disable. Disabling bash-sandbox removes the nono wrapper, not bash.
  # dotfiles.pi.extensions.bash-sandbox.enable = false;
  # dotfiles.pi.extensions.btw.enable = false;
  # dotfiles.pi.extensions.confluence-readonly.enable = false;

  # Shared Gondolin micro-VM sandbox. Disabled by default so the nono
  # bash-sandbox keeps working. To use it, enable this and disable
  # bash-sandbox; both override the same Pi tools. The config is written to
  # ~/.config/pi/gondolin-sandbox.json. See
  # home-manager/pi/gondolin-sandbox/README.md for every setting. Paths in
  # mounts expand ~ at runtime and are mounted at the same absolute path in
  # the guest.
  # dotfiles.pi.gondolinSandbox.enable = true;
  # dotfiles.pi.extensions.bash-sandbox.enable = false;
  # dotfiles.pi.gondolinSandbox.qemu.enable = true; # default true on Linux arm64
  # dotfiles.pi.gondolinSandbox.config = {
  #   mounts = [ "~/src" ];
  #   network.enabled = true;
  #   network.http.allowedHosts = [ "api.github.com" "*.npmjs.org" ];
  # };
  #
  # Network, secrets, SSH and remote machine examples for the Gondolin sandbox:
  # dotfiles.pi.gondolinSandbox.config = {
  #   network.enabled = true;
  #   network.http.allowedHosts = [ "api.github.com" "github.com" ];
  #   network.secrets.GITHUB_TOKEN = {
  #     fromEnv = "GITHUB_TOKEN";
  #     hosts = [ "api.github.com" ];
  #   };
  #   ssh.access.enabled = true;
  #   ssh.egress = {
  #     enabled = true;
  #     allowedHosts = [ "github.com" ];
  #     credentials."github.com".privateKeyFile = "~/.ssh/id_ed25519";
  #   };
  #   # remote.enabled = true;
  #   # remote.command = [ "ssh" "<ssh-target>" "gondolind" ];
  # };

  # Add custom Pi model providers. These are merged with the built-in providers.
  # dotfiles.pi.providers = {
  #   openrouter = {
  #     name = "OpenRouter";
  #     baseUrl = "https://openrouter.ai/api/v1";
  #     api = "openai-completions";
  #     apiKey = "$OPENROUTER_API_KEY";
  #     models = [
  #       { id = "openai/gpt-4o"; }
  #     ];
  #   };
  # };
}
