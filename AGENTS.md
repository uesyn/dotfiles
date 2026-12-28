# dotfiles

Personal dotfiles: Nix + home-manager flakes, public repository.

## Commands

Run from the repository root unless noted otherwise.

```sh
# Evaluate a flake attribute.
nix --extra-experimental-features 'nix-command flakes' eval .#formatter.x86_64-linux

# Plan a build.
nix --extra-experimental-features 'nix-command flakes' build .#home-manager --dry-run

# Apply the Home Manager configuration.
home-manager switch --flake . --impure -b backup --show-trace

# Format Nix files with nixfmt-tree.
nix fmt

# Format Neovim Lua files.
nix run nixpkgs#stylua -- home-manager/neovim/nvim

# Run Pi extension tests from home-manager/pi/extensions.
PI_TEST_PACKAGE_DIR=<installed pi package> node --test --import ./tests/register.mjs "*/tests/*.test.ts"
```

`nix` needs the experimental features flag inside the sandbox. Home Manager
requires `--impure` because flake evaluation reads environment variables.
`tests/register.mjs` is the only copy of the peer-module resolver, and it
stays out of the store tree Pi loads.

## Validation

- Nix changes: run `nix fmt` and evaluate or dry-run the affected attributes.
- Pi extension changes: run the extension tests above.
- Lua changes: run the stylua command above.
- Home Manager changes: after validation, stop Pi as described below, then
  apply the configuration with `home-manager switch` as shown above.

## Rules

- Never write an absolute home path, a username, a hostname, an email or a
  credential. Use `~` or a relative path, and resolve a machine path at runtime
  with `tmpdir()`, `homedir()` or `process.execPath`.
- Keep one directory per tool under `home-manager/`. The module that installs a
  tool owns that tool's nono grants (`dotfiles.nono.filesystem.*`,
  `dotfiles.nono.commandPolicies.*`), and `home-manager/nono/` holds core
  policy only.
- Register a Pi skill as an `xdg.configFile."pi/skills/<name>"` entry in
  `home-manager/pi/default.nix`. A directory added under `pi/skills/` alone is
  not installed.
- Keep this file to rules an agent cannot read off the code. Implementation
  detail belongs in the module's comments or its README.

## Pi

- An extension is `home-manager/pi/extensions/<name>/index.ts`, wired through
  `settings.extensions`. The whole tree is copied into one store directory that
  `~/.local/share/pi/extensions` links to, so imports between extensions
  resolve.
- `bash` (codemode's too) and `!`/`!!` run inside nono. `write`, `edit`, `read`,
  `grep`, `find`, `ls` and MCP run directly as Pi. Nested `nono run` does not
  work. See `home-manager/pi/extensions/bash-sandbox/README.md`.
- Delegate with the pstack `agent` tool. Run `git`, `gh` and `ast-grep` through
  the sandboxed `bash` tool.
- `mutableSettings = true` merges the declared settings into a writable
  `settings.json` on `home-manager switch`, not at launch, so stop Pi before
  you switch. A declared value wins and nested objects merge, but
  a declared array replaces the saved array, except `packages`, which merges by
  package identity. Removing a declaration leaves its saved value. Pi saves the
  model and thinking preferences there too.
- `home-manager/pi/context.md` is the default for
  `programs.pi-coding-agent.context` (`lib.mkDefault`). It installs as
  `~/.pi/agent/AGENTS.md`, which loads in every working directory. Rules for
  this repository stay in this file.
- Pi resolves an extension's `@earendil-works/pi-ai` to
  `dist/core/extensions/pi-ai-extension-view.{js,d.ts}`, not to the package
  root. That view's `StringEnum` returns `TUnsafe`, so
  `Static<typeof StringEnum(...)>` is a literal union.
- A theme is one file in `home-manager/pi/themes/`, and its file name must
  equal the theme `name` because Pi hot-reloads by that path. See its README.

## Pi Roam plugin UI

- Follow `pi:page` ("The look: Elanor, tokens, Max's specs"). Use Pi Roam's
  public `/v1/web` kit for settings rows, sheets and menus, and host-provided
  Elanor controls for ordinary interactions. Don't bundle another Elanor.
- Keep app-specific layout in scoped CSS modules beside the view. Use Elanor
  semantic tokens. Don't target another plugin's DOM or replace shared chrome
  for a change that belongs to one app.
- Check desktop and narrow layouts, light and dark, on an isolated test host.
  Don't exercise settings or session mutations against the running Pi.

## Pi Roam plugin localization

- Use Pi Roam's `plugin.messages` in `messages.ts`, English first, and register
  `Translations` in the web facet. Update English and Japanese together,
  including accessible names, placeholders, confirmations and user-facing errors.
  Keep manifest text in English and contribute Japanese `PluginTexts`.
- Use `useMessages` in React and `messages.message()` for data. Translate
  complete sentences with parameters, not fragments joined in English order.
  Keep agent prompts, tool descriptions, diagnostics and error codes in English.
- After `npm ci` in `home-manager/pi-roam/plugins/studio/`, run
  `node --test home-manager/pi-roam/plugins/messages.test.mjs` from the repo
  root and typecheck the affected plugins.

## nono

- The profile comes from `home-manager/nono/default.nix` and renders to
  `~/.config/nono/profiles/agents.json`. The option descriptions there carry
  the policy.
- A module adds its runtime home with `dotfiles.nono.filesystem.allow`. Linux
  rejects a deny below a grant, so `~/.cargo` has no credentials deny.
- The exec gate is rebuilt on every activation from the non-writable `PATH`
  directories and their lib closure. Every other store binary fails with
  `EACCES`, which can block builds, `nix fmt` and `nix run`. A tool
  that execs helpers by absolute path needs their directory in
  `commandPolicies.executableDirs`.
- `gh` denies by default against a read-only allowlist, so it needs the
  subcommand path first and no leading flags. `git` allows local work and
  denies the remote operations, and clone is its only networked command. A
  leading global flag skips the git deny list and still leaves git offline.
- `deny_credentials` for `~/.ssh` stays in the outer profile. Only the mediated
  `git commit` sandbox on macOS overrides it for reads.

## build-essential

`gcc.nix` keeps generated ELF files on the stable `~/.local/nix-runtime` prefix
instead of a store hash. See `home-manager/build-essential/README.md`. The
prefix and the GCC `libexec` helpers have their own nono grants, and the prefix
must stay read-only so the exec gate trusts it.

## Git

- `pre-commit` and `pre-push` block `master`, `main`, `release.*` and
  `gh-pages`. Bypass per repository with `git-allow -y` and re-enable with
  `git-allow -n`.
- Home-manager links the hooks into a store linkFarm at `core.hooksPath`. On
  Linux the linkFarm and the Nix Bash directory are in
  `commandPolicies.executableDirs`, and each hook target is in
  `commandPolicies.gitExecPaths`.
- `ghq.root = ~/src`, `GIT_EDITOR = nvim`.

## Neovim

- `home-manager/neovim/default.nix` installs Neovim, lists the plugins and holds
  `init.lua`, a list of `require` calls. Home Manager generates
  `~/.config/nvim/init.lua`, so `home-manager/neovim/nvim/` has none.
- A plugin is one lz.n spec in `nvim/lua/plugins/<plugin>.lua`, where `after`
  sets it up and adds keymaps, and `keys`, `ft` and `event` only trigger. An
  LSP server is a declarative table in `nvim/lsp/<server>.lua`.
- Use `vim.opt.*` (`vim.opt_local.*` in `ftplugin/`), `local` everywhere except
  the statusline, a `desc` on every keymap, and a comment with a `-- ref:` link
  wherever the code needs a reason. A lazy plugin is `optional = true` in
  `programs.neovim.plugins`.

## Tools

Go is a mise tool, and `gopls` is the only Go binary from Nix, because nixpkgs
Go re-execs `$GOROOT/pkg/tool`, which the exec gate denies. Add a tool the same
way: mise when it execs helpers outside `PATH`, Nix otherwise.
