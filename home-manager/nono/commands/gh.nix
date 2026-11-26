{ ... }:
let
  # argv matchers for `command_policies` invocation rules.
  argvPrefix = prefix: { argv.prefix = prefix; };

  # Allowed `gh` subcommands (read-only). Everything else is denied, so an
  # unknown or mutating command fails closed and help of denied commands is
  # not shown. Matching is `argv.prefix`: the subcommand path must come
  # first, so flags go after it (`gh pr list -R owner/repo`); leading
  # flags (`gh -R owner/repo pr list`) are denied. `contains` is not used
  # because another command's arguments could satisfy it
  # (`gh api -f repo list`). `gh api` stays denied: it takes any HTTP method
  # and `--method GET` cannot be told apart from a later `-X POST`, and
  # `auth token`, `browse`, `copilot` and `extension exec` stay denied
  # because they hand out credentials, open a browser, or run arbitrary
  # binaries.
  ghAllowRules = [
    [ "status" ]
    [ "--version" ]
    [ "--help" ]
    [ "-h" ]
    [ "help" ]
    [ "completion" ]
    [ "licenses" ]

    [
      "auth"
      "status"
    ]
    [
      "alias"
      "list"
    ]
    [
      "config"
      "get"
    ]
    [
      "config"
      "list"
    ]
    [
      "agent-task"
      "list"
    ]
    [
      "agent-task"
      "view"
    ]

    [
      "pr"
      "list"
    ]
    [
      "pr"
      "view"
    ]
    [
      "pr"
      "status"
    ]
    [
      "pr"
      "checks"
    ]
    [
      "pr"
      "diff"
    ]

    [
      "issue"
      "list"
    ]
    [
      "issue"
      "status"
    ]
    [
      "issue"
      "view"
    ]

    [
      "issue"
      "artifact"
      "list"
    ]
    [
      "issue"
      "artifact"
      "view"
    ]

    [
      "release"
      "list"
    ]
    [
      "release"
      "view"
    ]
    [
      "release"
      "download"
    ]
    [
      "release"
      "verify"
    ]
    [
      "release"
      "verify-asset"
    ]

    [
      "repo"
      "list"
    ]
    [
      "repo"
      "view"
    ]
    [
      "repo"
      "gitignore"
    ]
    [
      "repo"
      "license"
    ]
    [
      "repo"
      "read-dir"
    ]
    [
      "repo"
      "read-file"
    ]
    [
      "repo"
      "autolink"
      "list"
    ]
    [
      "repo"
      "autolink"
      "view"
    ]
    [
      "repo"
      "deploy-key"
      "list"
    ]

    [
      "workflow"
      "list"
    ]
    [
      "workflow"
      "view"
    ]

    [
      "run"
      "list"
    ]
    [
      "run"
      "view"
    ]
    [
      "run"
      "watch"
    ]
    [
      "run"
      "download"
    ]

    [
      "cache"
      "list"
    ]

    [
      "codespace"
      "list"
    ]
    [
      "codespace"
      "view"
    ]
    [
      "codespace"
      "logs"
    ]

    [
      "event"
      "subscription"
      "list"
    ]
    [
      "event"
      "subscription"
      "view"
    ]

    [
      "extension"
      "list"
    ]
    [
      "extension"
      "search"
    ]

    [
      "gist"
      "list"
    ]
    [
      "gist"
      "view"
    ]

    [
      "discussion"
      "list"
    ]
    [
      "discussion"
      "view"
    ]

    [
      "project"
      "list"
    ]
    [
      "project"
      "view"
    ]
    [
      "project"
      "field-list"
    ]
    [
      "project"
      "item-list"
    ]

    [
      "label"
      "list"
    ]

    [
      "gpg-key"
      "list"
    ]
    [
      "ssh-key"
      "list"
    ]

    [
      "skill"
      "list"
    ]
    [
      "skill"
      "preview"
    ]
    [
      "skill"
      "search"
    ]

    [
      "secret"
      "list"
    ]
    [
      "variable"
      "list"
    ]
    [
      "variable"
      "get"
    ]

    [
      "search"
      "code"
    ]
    [
      "search"
      "commits"
    ]
    [
      "search"
      "issues"
    ]
    [
      "search"
      "prs"
    ]
    [
      "search"
      "repos"
    ]

    [
      "org"
      "list"
    ]

    [
      "ruleset"
      "check"
    ]
    [
      "ruleset"
      "list"
    ]
    [
      "ruleset"
      "view"
    ]

    [
      "attestation"
      "verify"
    ]
    [
      "attestation"
      "download"
    ]
    [
      "attestation"
      "trusted-root"
    ]
  ];

  # Tool-sandbox children start network-blocked and only get egress via an
  # explicit `network` grant. gh opts in (`allow_all`); git stays offline
  # except for its argv-prefix clone intercept's dedicated sandbox.
  ghSandbox = {
    fs_read = [
      "."
      "/nix/store"
      "~/.config/gh"
      "~/.config/git"
    ];
    # CA bundles (Linux / macOS); missing paths are skipped.
    fs_read_file = [
      "/etc/ssl/certs/ca-certificates.crt"
      "/etc/ssl/cert.pem"
    ];
    fs_write = [ "." ];
    network.allow_all = true;
  };
  # `deny` runs before `allow`, so these rules grant nothing: they only replace
  # the message a front-placed global flag gets with the form that works. Most
  # allowed subcommands take no `-R`, so the message names both forms.
  flagHintReason = "flags go after the subcommand: gh pr list -R owner/repo; a command without -R takes the repo as an argument: gh repo view owner/repo";
  ghFlagHints = map (flag: {
    argv.prefix = [ flag ];
    reason = flagHintReason;
  }) [
    "-R"
    "--repo"
  ];
  ghInvocationPolicy = {
    default = "deny";
    deny = ghFlagHints;
    allow = map argvPrefix ghAllowRules;
  };
in
{
  dotfiles.nono.commandPolicies.commands.gh = pkgs: {
    executable = "${pkgs.gh}/bin/.gh-wrapped";
    can_use = [ "git" ];
    from.session = {
      sandbox = ghSandbox;
      invocation_policy = ghInvocationPolicy;
    };
  };
}
