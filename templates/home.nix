{ publicGitHubHost, ... }:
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

  # Pi Roam (separate from the Pi coding agent below). Studio needs the
  # review workbench. Set studio.suite to true for a single plugin bundle.
  # dotfiles.pi-roam = {
  #   enable = true;
  #   review-workbench.enable = true;
  #   studio.enable = true;
  #   studio.suite = false;
  #
  #   # Default Pi's pi.json. Do not store secrets in Nix settings.
  #   settings.kinds."pi.sessions.defaults".value.shared = false;
  #
  #   # Global servers in the default Pi's mcp.json, shared across sessions.
  #   # Use a command and args for stdio, or a URL for Streamable HTTP.
  #   mcp.servers = {
  #     # docs = { url = docsMcpUrl; };
  #     # local_tools = { command = localMcpCommand; args = [ "stdio" ]; };
  #   };
  #
  #   # Independent of Git credential helpers. No hosts by default here.
  #   # Use bare hostnames, not URLs. Sign in with gh for each one.
  #   github-mcp = {
  #     enable = true;
  #     readOnly = true;
  #     hosts = [ publicGitHubHost ]; # Append enterprise hostnames here.
  #   };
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
  # ~/.config/pi/gondolin-sandbox.json. Paths in mounts expand ~ at runtime
  # and are mounted at the same absolute path in the guest. On Linux,
  # home-manager/qemu/default.nix installs pkgs.qemu through home.packages.
  # The matching gondolin CLI version is installed by mise from the Pi package
  # dependency and added to Pi's wrapped PATH.
  #
  # dotfiles.pi.gondolinSandbox.enable = true;
  # dotfiles.pi.extensions.bash-sandbox.enable = false;
  #
  # Every gondolinSandbox.config option is shown below. The values are the
  # defaults unless a comment says otherwise. Values marked null accept a
  # string or number, or null to use Gondolin's default.
  # dotfiles.pi.gondolinSandbox.config = {
  #   # Config format version. Only 1 is accepted.
  #   version = 1;
  #
  #   # VM resources, image and backend.
  #   vm.memory = "1G"; # QEMU size syntax.
  #   vm.cpus = 2; # integer >= 1.
  #   vm.image = null; # image selector or local asset directory string; remote uses native.image.
  #   vm.vmm = "auto"; # "auto", "qemu" or "krun".
  #   vm.qemuPath = null; # QEMU binary path; on a remote daemon, a path on that machine.
  #   vm.krunRunnerPath = null; # krun runner path; on a remote daemon, a path on that machine.
  #   vm.rootfs.mode = null; # "cow", "memory", "readonly" or null.
  #   vm.rootfs.size = null; # minimum root disk size, e.g. "8G" or bytes.
  #   vm.startTimeoutMs = 120000; # guest readiness timeout; <= 0 disables it.
  #   vm.maxQueuedExecs = null; # integer >= 1; null uses Gondolin's default.
  #   vm.debug = false; # true or a list of net, exec, vfs, protocol, timing.
  #   vm.mitmCertDir = null; # Gondolin MITM CA directory; ~ expands.
  #
  #   # Policy for the automatic cwd mount. A cwd covered by an explicit
  #   # mount uses that mount's policy instead.
  #   workspace.readonly = false;
  #   workspace.hide = [ ]; # paths hidden inside the cwd mount.
  #   workspace.hideWriteMode = "deny"; # "deny" or "tmpfs".
  #
  #   # Extra host directories mounted at the same absolute path in the guest.
  #   # A string is shorthand for an object with path. Relative paths, ~user,
  #   # /, /proc, /sys, /dev, /run, /etc and /etc/gondolin are rejected.
  #   mounts = [ ];
  #   # mounts = [ "~/src" ];
  #   # mounts = [
  #   #   {
  #   #     path = "~/src";
  #   #     readonly = false;
  #   #     hide = [ ".env" ".npmrc" ];
  #   #     hideWriteMode = "deny";
  #   #   }
  #   # ];
  #
  #   # Guest environment. The full Pi host environment is never passed.
  #   # HOME defaults to the host home directory; set HOME here to override it.
  #   environment.pass = [ ]; # host variable names copied when defined.
  #   environment.set = { }; # literal guest variables, e.g. { CI = "1"; }.
  #
  #   # Network egress. HTTP, DNS, TCP, SSH egress and secrets apply only when
  #   # enabled is true. With enabled true and allowedHosts empty, all mediated
  #   # HTTP(S) is denied. Use [ "*" ] to allow every public host.
  #   network.enabled = false;
  #   network.http.allowedHosts = [ ]; # host patterns with * wildcards.
  #   network.http.allowedInternalHosts = [ ]; # host patterns allowed to resolve internally.
  #   network.http.blockInternalRanges = true;
  #   network.http.allowWebSockets = false;
  #   network.http.maxHttpBodyBytes = null; # null uses Gondolin's 64 MiB default.
  #   network.http.maxHttpResponseBodyBytes = null; # null uses Gondolin's 64 MiB default.
  #   network.http.replaceSecretsInQuery = false;
  #   network.http.secretPlaceholderMode = "shared"; # "shared" or "unique".
  #   network.http.secretMarkerEnv = "GONDOLIN_SECRET"; # null in unique mode or to hide the marker.
  #   network.http.policyFile = null; # tier-2 .js, .mjs or .ts policy file; ~ expands.
  #   network.dns.mode = null; # "synthetic", "trusted", "open" or null (synthetic).
  #   network.dns.trustedServers = [ ]; # IPv4 resolvers for trusted mode.
  #   network.dns.syntheticIPv4 = null;
  #   network.dns.syntheticIPv6 = null;
  #   network.dns.syntheticTtlSeconds = null;
  #   network.dns.syntheticHostMapping = null; # "single", "per-host" or null.
  #   # ssh.egress and tcp.hosts require synthetic DNS and per-host mapping.
  #   network.tcp.hosts = { }; # guest HOST[:PORT] -> upstream HOST:PORT.
  #   network.secrets = { }; # NAME -> { fromEnv, hosts, placeholder }.
  #   # network.secrets.GITHUB_TOKEN = {
  #   #   fromEnv = "GITHUB_TOKEN"; # defaults to the secret name.
  #   #   hosts = [ "api.github.com" ]; # required, non-empty.
  #   #   placeholder = null; # optional fixed placeholder.
  #   # };
  #
  #   # SSH access to the guest and SSH egress from the guest.
  #   ssh.access.enabled = false;
  #   ssh.access.user = "root"; # must exist in the guest image.
  #   ssh.access.listenHost = "127.0.0.1";
  #   ssh.access.listenPort = 0; # 0 picks an ephemeral host port.
  #   ssh.egress.enabled = false; # requires network.enabled and allowedHosts.
  #   ssh.egress.allowedHosts = [ ]; # host patterns; HOST:PORT allows non-standard ports.
  #   ssh.egress.agentEnv = null; # host variable naming ssh-agent socket; unsupported remote.
  #   ssh.egress.knownHostsFile = null; # upstream known_hosts path; ~ expands.
  #   ssh.egress.credentials = { }; # host pattern -> { username, privateKeyFile, passphraseEnv }.
  #   # ssh.egress.credentials."github.com" = {
  #   #   username = null;
  #   #   privateKeyFile = "~/.ssh/id_ed25519";
  #   #   passphraseEnv = null;
  #   # };
  #   ssh.egress.execPolicy.mode = "git"; # "default", "deny", "allow" or "git".
  #   ssh.egress.execPolicy.repositories = [ "*" ]; # git mode allowlist; * allows all.
  #   ssh.egress.execPolicy.allowPush = false; # allow git-receive-pack in git mode.
  #
  #   # Run gondolind on another machine. Mounts then use daemon-side
  #   # directories at the same absolute path; local files are not shared.
  #   remote.enabled = false;
  #   remote.command = [ ]; # required when enabled; e.g. [ "ssh" "<ssh-target>" "gondolind" ].
  #
  #   # Expose guest HTTP servers on a host port. Node ingress hooks are not
  #   # configurable from JSON.
  #   ingress.enabled = false;
  #   ingress.listenHost = "127.0.0.1";
  #   ingress.listenPort = 0; # 0 picks an ephemeral host port.
  #   ingress.allowWebSockets = false;
  #   ingress.routes = [ ]; # { prefix, port, stripPrefix }.
  #   # ingress.routes = [ { prefix = "/"; port = 8000; stripPrefix = true; } ];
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
