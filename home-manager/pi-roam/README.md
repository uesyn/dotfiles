# Pi Roam

The experimental package uses the published npm release of
`@earendil-works/pi-roam` and its dependencies, including `pi-env`. Nix fetches
and verifies the npm tarballs using `package-lock.json`, with no separate daemon
hashes, and wraps the release entry point with nixpkgs' Node.js 27 (currently an
alpha). npm lifecycle scripts are disabled. The published pi-env daemons are
kept unchanged for local use and deployment to SSH machines. Runtime settings,
data, logs and caches remain outside the Nix store. The flake offers the package
on x86_64-linux, aarch64-linux and aarch64-darwin; only x86_64-linux has been
built and run so far.

Build with `nix build .#pi-roam`. Home Manager installs it by default; set
`dotfiles.pi-roam.enable = false;` to disable it. The existing Pi coding agent
and its configuration are separate. Stop Pi before switching Home Manager, then run
`home-manager switch --flake . --impure -b backup --show-trace`.

To update, change the exact version in `package.json` and regenerate the lock:

```sh
npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefix home-manager/pi-roam
nix build .#pi-roam
```

Review both files and repeat the runtime checks after updates; updating nixpkgs
can also change Node. No global npm install or install script is used.

At 1.11.0 the build, version command, temporary server start and stop, HTTP
root and plugin listing have been tested on x86_64-linux. Start and stop also
succeeded with `PI_ROAM_LOCAL_PI_ENV=1`. The daemon files have been checked
byte-for-byte against the npm release, and an x64 daemon connection reports
version 1.11.0. The Nix build checks that Pi Roam finds and can start npm next
to its Node executable. A request for a nonexistent npm plugin reached npm's
registry lookup; installing an actual npm plugin has not yet been tested.
Local session and browser interaction, and SSH deployment to Linux x64 and
arm64, are also unverified. Do not treat the package as production-validated
until the remaining checks pass.

## Gondolin machine plugin

`plugins/gondolin-machine/` contains the experimental Pi Roam machine plugin;
it is separate from the Pi coding agent's Gondolin sandbox. When Pi Roam is
enabled, Home Manager places the Nix-built plugin in the shared Pi Roam plugin
root, which applies to every Pi on the device. Pi Roam manages each machine's
settings and lifecycle. Networking is enabled with HTTP(S) egress denied by
default, and no host mounts are configured. The plugin is not a production
security boundary. See the plugin's README for limitations.

Stop VMs and Pi Roam before switching. If a Pi already has a source for
`gondolin.machine`, remove that source through Pi Roam before switching to this
copy; verify its data is backed up and the expected plugin is loaded before
starting VMs. The source switch and preservation of existing machines still
need verification. Disabling Pi Roam removes the shared plugin link, not Pi
Roam's saved machine settings.

The source tests use `npm install --ignore-scripts` in the plugin directory,
then `npm run check` and `npm test`. The Nix-built plugin and shared-root link
still require end-to-end verification with the installed Pi Roam package and a
separate session worker. A source-tree shared-root symlink test alone does not
validate the Nix Store layout or native Gondolin helper execution.
