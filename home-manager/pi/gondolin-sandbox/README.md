# pi-gondolin-sandbox

A Pi package that routes the built-in `read`, `write`, `edit`, `bash`, `grep`, `find` and `ls` tools, plus user `!`/`!!` commands and codemode tool calls, into a shared Gondolin micro-VM.

The VM is owned by a detached supervisor process, not by a Pi session. Multiple Pi sessions and multiple Pi processes use the same VM through a local Unix socket. The first tool call starts the supervisor and the VM when they are not running. `/sandbox start` and `/sandbox stop` control the VM explicitly.

## Scope

Routed into the VM:

- Pi tools: `read`, `write`, `edit`, `bash`, `grep`, `find`, `ls`
- User bash: `!` and `!!`
- `codemode` calls to the routed tools

Not routed into the VM:

- Pi itself, other extensions and MCP tools
- `agent` subagents are separate Pi processes. They share the same VM when they use the same config file and their cwd is mounted.
- Guest filesystem paths outside mounted directories are not host paths. Only directories in `mounts` and the automatically mounted session cwd are shared with the host.

## Architecture

```text
Pi session A ─┐
Pi session B ─┼─ Unix socket RPC ─> supervisor process ─> gondolind ─> VM
Pi session C ─┘                       (owns VM, SSH, ingress, secrets)
```

- The supervisor is detached and survives Pi exit and session switches. `session_shutdown` closes only that session's client connection.
- `/sandbox stop` stops the VM, closes SSH and ingress, removes the socket and exits the supervisor. The next routed tool call auto-starts a new supervisor and VM.
- `/sandbox restart` stops the supervisor and starts a new one with the current session's environment and the current config file. Use it to apply config changes, mount changes, or changed secret environment variables.
- The mount table is fixed when the VM starts. The starting session's cwd is mounted at the same absolute path if no configured mount already covers it. A later session whose cwd is not inside any mounted directory fails closed with an error. Add the directory to `mounts` or run `/sandbox restart` from that session.
- Concurrent sessions share `/tmp`, installed guest packages, files and processes. File writes from different sessions are not serialized across processes.
- Each client connection owns its exec requests. Closing a client connection aborts that client's active execs. `/sandbox stop` refuses while execs are active unless `--force` is passed.

## Slash commands

| Command | Behavior |
| --- | --- |
| `/sandbox` or `/sandbox status` | Show the VM id, mounts, network summary, SSH access command, ingress URL, supervisor pid, connected clients and active execs. Does not start a VM. |
| `/sandbox start` | Start the supervisor and VM with the current session's cwd and configured mounts. If the VM is already running, show its status. |
| `/sandbox stop` | Stop the VM and supervisor. Refuses while execs are active; `/sandbox stop --force` aborts active execs and stops. |
| `/sandbox restart` | Stop and start again with the current config and environment. Accepts `--force`. |

`stop` and `restart` require Pi to be idle in the current session. The supervisor also checks active execs from every connected session.

## Runtime requirements

- Node.js 24 or newer. The package runs the extension and supervisor as TypeScript through Node's type stripping.
- `@earendil-works/gondolin` 0.15.0, installed from `package-lock.json`.
- The Gondolin daemon platform package matching the host. npm installs it as an optional dependency.
- A VM backend:
  - krun on macOS arm64 and on Linux x86_64 with read/write `/dev/kvm`
  - QEMU on other Linux configurations, or when `vm.vmm` is `"qemu"` or krun is unavailable
- Guest images are downloaded on first VM start by Gondolin. The default image is `alpine-base:latest`.

The daemon binary is found through Gondolin's normal lookup. The optional platform package is enough unless `GONDOLIN_NATIVE_BIN` overrides it.

## Updating the guest image

Gondolin caches the default `alpine-base:latest` image as a local ref on first use. Pulling an existing ref does not refresh it. To pick up a new image release, stop the VM and remove the local ref before pulling again:

```sh
# Stop the shared supervisor and VM first.
# Then run with the same @earendil-works/gondolin version as package.json:
npx -y @earendil-works/gondolin@0.15.0 image rm alpine-base:latest --yes
npx -y @earendil-works/gondolin@0.15.0 image pull alpine-base:latest
npx -y @earendil-works/gondolin@0.15.0 image ls
```

The image store is shared by the SDK, CLI and daemon under `~/.cache/gondolin/images`, or `$XDG_CACHE_HOME/gondolin/images`, or `GONDOLIN_IMAGE_STORE` when set. On a machine using this repository's Home Manager configuration, the `gondolin` CLI is managed by mise at the same version as the Pi package dependency, so `gondolin image ...` can be used directly instead of `npx`. The Pi module also wraps that shim into `programs.pi-coding-agent.extraPackages`.

`gondolin image pull` alone does not move an existing local ref. The next tool call auto-starts a new VM from the updated ref; `/sandbox start` does the same explicitly.

To pin an image release, set `vm.image` to a versioned tag such as `"alpine-base:0.4.0"` and run `/sandbox restart`. Versioned tags do not move, so changing to a new tag downloads the new image on the next VM start. A custom image built with `gondolin build` or imported with `gondolin image import` is selected the same way through `vm.image`, either as a local asset directory or an image ref.

A remote daemon uses its own image store on the remote machine. Run the image remove and pull commands there, not on the controller. Old image objects remain available for checkpoints; clean them up with `gondolin image rm --untagged --yes` after the checkpoints are no longer needed.

Updating the `@earendil-works/gondolin` package itself is separate from updating guest images. Bump the version in `package.json` and `package-lock.json` in `home-manager/pi/gondolin-sandbox/`, then apply the Home Manager change. Image releases are listed in Gondolin's registry independently of package releases.

## Configuration file

The default config path is:

```text
$XDG_CONFIG_HOME/pi/gondolin-sandbox.json
```

or `~/.config/pi/gondolin-sandbox.json` when `XDG_CONFIG_HOME` is unset. `PI_GONDOLIN_SANDBOX_CONFIG` overrides the path and expands `~`.

- A missing file uses the safe defaults: local daemon, workspace cwd mounted read-write at the same absolute path, network disabled, SSH disabled, remote disabled, ingress disabled, no host environment inheritance.
- An existing file must be valid JSON and pass the schema. Unknown keys, wrong types and invalid combinations are errors. The sandbox fails closed and never falls back to host execution.
- The supervisor loads config and resolves environment variables once at startup. Use `/sandbox restart` after editing the config or changing host environment variables used by `environment.pass`, `environment.set`, `network.secrets`, or `ssh.egress`.
- A project `.pi/` config is never read. Sandbox policy comes only from the user config file.

### Mounts and path matching

All mounts use one absolute path on both sides. The host path is the guest path. `~` expands to the home directory. A config path `~/src` therefore becomes the resolved absolute path under the home directory in both host and guest.

```json
{
  "workspace": {
    "readonly": false,
    "hide": [".env"],
    "hideWriteMode": "deny"
  },
  "mounts": [
    "~/src",
    {
      "path": "~/work",
      "readonly": true,
      "hide": [".env", ".npmrc"],
      "hideWriteMode": "deny"
    }
  ]
}
```

- `workspace` applies to the automatic cwd mount added when the starting session's cwd is not covered by `mounts`.
- A configured mount covering the cwd is used as is; no duplicate cwd mount is added.
- Relative paths, `~user`, `/`, `/proc`, `/sys`, `/dev`, `/run`, `/etc` and `/etc/gondolin` are rejected. Duplicate paths are rejected.
- `hide` uses Gondolin's `createShadowPathPredicate()`. Each entry is a path inside the mount root, for example `/.env` or `.env`.
- `hideWriteMode` is `"deny"` (default) or `"tmpfs"`. `"tmpfs"` lets the guest create hidden files in guest memory without touching the host file.
- `readonly: true` rejects guest writes to the mount.
- Host-side symlinks that escape a mount behave as missing in the guest, as Gondolin's `RealFSProvider` enforces.
- The VM's `HOME` defaults to the host home directory. Set `environment.set.HOME` to override it.

### Environment

Pi's full host environment is never passed to the VM. Guest environment comes from:

1. `HOME` set to the host home directory.
2. Values in `environment.set`.
3. Host values copied by name in `environment.pass`, only when defined.
4. Secret placeholders returned by `createHttpHooks()`.

`BashOperations` receives Pi's host environment, but the sandbox ignores it. `ssh` and network credentials stay in the supervisor process.

### HTTP policy and secrets

HTTP and HTTPS egress is mediated by Gondolin. `network.enabled` must be true for HTTP, DNS, TCP, SSH egress and secrets to apply. With `network.enabled: true` and no `allowedHosts`, all mediated HTTP(S) is denied because the default `allowedHosts` is `[]`. Use `["*"]` to allow all public hosts.

A tier-2 policy file can define `isRequestAllowed`, `isIpAllowed`, `onRequest` and `onResponse` as described by Gondolin's HTTP Hooks documentation. The file runs in the daemon, not in the Pi process, and works with remote daemons. Node.js callbacks are not part of the JSON config.

```json
{
  "network": {
    "enabled": true,
    "http": {
      "allowedHosts": ["api.github.com", "*.npmjs.org"],
      "allowedInternalHosts": [],
      "blockInternalRanges": true,
      "allowWebSockets": false,
      "maxHttpBodyBytes": 67108864,
      "maxHttpResponseBodyBytes": 67108864,
      "replaceSecretsInQuery": false,
      "secretPlaceholderMode": "shared",
      "secretMarkerEnv": "GONDOLIN_SECRET",
      "policyFile": null
    },
    "dns": {
      "mode": "synthetic",
      "trustedServers": [],
      "syntheticIPv4": null,
      "syntheticIPv6": null,
      "syntheticTtlSeconds": null,
      "syntheticHostMapping": "per-host"
    },
    "tcp": {
      "hosts": {
        "pg.internal": "127.0.0.1:5432"
      }
    },
    "secrets": {
      "GITHUB_TOKEN": {
        "fromEnv": "GITHUB_TOKEN",
        "hosts": ["api.github.com"],
        "placeholder": null
      }
    }
  }
}
```

Secret names cannot collide with `environment.pass` or `environment.set`. When a secret's `fromEnv` variable is missing, VM start fails. The guest receives a placeholder; the supervisor substitutes the real value only for the secret's allowed hosts. `secretMarkerEnv` defaults to `GONDOLIN_SECRET` in `shared` mode and must be null in `unique` mode.

### SSH

`ssh.access` starts an SSH server in the guest and a host-local forwarder through `vm.enableSsh()`. The ready-to-run command is shown by `/sandbox status`. The SSH session runs inside the same guest, so it sees the same mounted directories as the tools.

`ssh.egress` allows outbound SSH from the guest through `VMOptions.ssh`. It requires `network.enabled: true` and a non-empty `allowedHosts`. `agentEnv` names a host environment variable holding the ssh-agent socket path. `credentials` reads private keys from files on the host; `passphraseEnv` names an environment variable for the passphrase. Host ssh-agent is rejected when `remote.enabled` is true; use credentials instead.

`execPolicy` modes:

- `"default"` or `"allow"`: allow Gondolin's default non-interactive SSH exec requests.
- `"deny"`: deny every SSH exec request.
- `"git"`: allow only git upload-pack, plus receive-pack when `allowPush` is true, for repositories matching `repositories`. `"*"` matches every repository. Requests that are not git commands are denied.

```json
{
  "ssh": {
    "access": {
      "enabled": false,
      "user": "root",
      "listenHost": "127.0.0.1",
      "listenPort": 0
    },
    "egress": {
      "enabled": true,
      "allowedHosts": ["github.com"],
      "agentEnv": null,
      "knownHostsFile": "~/.ssh/known_hosts",
      "credentials": {
        "github.com": {
          "username": "git",
          "privateKeyFile": "~/.ssh/id_ed25519",
          "passphraseEnv": null
        }
      },
      "execPolicy": {
        "mode": "git",
        "repositories": ["org/repo.git"],
        "allowPush": false
      }
    }
  }
}
```

### Remote machines

Set `remote.enabled: true` and `remote.command` to the argv that starts `gondolind` on the remote machine, for example `["ssh", "<ssh-target>", "gondolind"]`. `vm.image` becomes the daemon's image selector (`native.image`) when set. Local-only sandbox image paths are not sent.

Configured mounts and the automatic workspace mounting use `nativeMounts.host()` on the daemon's machine at the same absolute path in the guest. The path must exist on the remote machine. Gondolin rejects same-path controller mounts for remote daemons when the path is under the controller's home, temp directory or cwd, so remote mode does not serve controller files through the daemon connection. Local files are not shared with a remote VM unless they exist at the same path on the remote machine. `~` still expands on the controller, so use an explicit matching path when the remote home directory differs.

Remote daemons need the `gondolin` binary and QEMU (the remote default backend) or a krun runner on the remote machine. See Gondolin's Remote Machines documentation for copying the binary and remote restrictions. `ssh.egress.agentEnv` is rejected in remote mode. Mount directories are checked by the daemon, not by the controller.

### Ingress

`ingress.enabled` calls `vm.enableIngress()` with the configured listen host, port and WebSocket setting. `ingress.routes` calls `vm.setIngressRoutes()` after the VM starts. Ingress hooks are Node callbacks and are not configurable from JSON.

### Debugging

`vm.debug` is passed to Gondolin as `sandbox.debug`. When enabled, debug messages and supervisor errors are appended to the supervisor log beside the socket, `gondolin-<hash>.sock.log`, inside the runtime directory. `runtimeDir` is `PI_GONDOLIN_SANDBOX_RUNTIME_DIR` when set, otherwise `$XDG_RUNTIME_DIR/pi-gondolin-sandbox`, otherwise a user-specific directory under `tmpdir()`.

## Configuration reference

### Top level

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `version` | integer | `1` | Config format version. Only `1` is accepted. |
| `vm` | object | see below | VM resources, image, backend and debug settings. |
| `workspace` | object | see below | Policy for the automatic cwd mount. |
| `mounts` | array | `[]` | Additional host directories mounted at the same absolute path in the guest. |
| `environment` | object | see below | Guest environment selection. |
| `network` | object | disabled | HTTP, DNS, TCP and secret policy. |
| `ssh` | object | disabled | SSH access to the guest and SSH egress from the guest. |
| `remote` | object | disabled | Run the Gondolin daemon on another machine. |
| `ingress` | object | disabled | Expose guest HTTP servers on a host port. |

### `vm`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `memory` | string | `"1G"` | Guest memory in QEMU size syntax. |
| `cpus` | integer >= 1 | `2` | Guest vCPU count. |
| `image` | string or null | `null` | Image selector or local asset directory string. Local: passed as `sandbox.imagePath`. Remote: passed as `native.image`. Null uses Gondolin's default image. |
| `vmm` | `"auto"`, `"qemu"`, `"krun"` | `"auto"` | VM backend. `"auto"` lets Gondolin choose. `"qemu"` or `"krun"` sets `sandbox.vmm`. |
| `qemuPath` | string or null | `null` | QEMU binary path. `~` expands. On a remote daemon this is a path on the daemon machine. |
| `krunRunnerPath` | string or null | `null` | krun runner binary path. `~` expands. On a remote daemon this is a path on the daemon machine. |
| `rootfs.mode` | `"cow"`, `"memory"`, `"readonly"`, or null | `null` | Root disk mode. Null uses Gondolin's default. |
| `rootfs.size` | string, number, or null | `null` | Minimum root disk size, such as `"8G"` or bytes. |
| `startTimeoutMs` | number | `120000` | Guest readiness timeout in milliseconds. `<= 0` disables the timeout. |
| `maxQueuedExecs` | integer >= 1 or null | `null` | Maximum running plus queued execs across all sessions. Null uses Gondolin's default. |
| `debug` | boolean or array | `false` | Gondolin debug flags: `net`, `exec`, `vfs`, `protocol`, `timing`. `true` enables all. |
| `mitmCertDir` | string or null | `null` | Directory for Gondolin's MITM CA certificate and key. `~` expands. |

### `workspace` and `mounts`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `workspace.readonly` | boolean | `false` | Make the automatic cwd mount read-only. |
| `workspace.hide` | string array | `[]` | Paths hidden inside the automatic cwd mount. |
| `workspace.hideWriteMode` | `"deny"`, `"tmpfs"` | `"deny"` | Whether writes to hidden paths are denied or redirected to guest memory. |
| `mounts[]` | string or object | none | A string is shorthand for `{ "path": "..." }`. Objects accept `path`, `readonly`, `hide` and `hideWriteMode` with the same meanings as above. `path` is required and expands `~`. |

### `environment`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `pass` | string array | `[]` | Host environment variable names copied into the guest when defined. Missing names are skipped. |
| `set` | object of strings | `{}` | Literal guest environment variables. `HOME` defaults to the host home directory and can be overridden here. |

### `network`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `network.enabled` | boolean | `false` | Enable the guest network device. When false, HTTP, DNS, TCP, SSH egress and secrets are not configured. |
| `network.http.allowedHosts` | string array | `[]` | Allowed HTTP(S) host patterns with `*` wildcards. Empty denies all mediated HTTP(S). `["*"]` allows all public hosts. |
| `network.http.allowedInternalHosts` | string array | `[]` | Host patterns allowed to resolve to internal or loopback addresses. |
| `network.http.blockInternalRanges` | boolean | `true` | Block internal address ranges for all other hosts. |
| `network.http.allowWebSockets` | boolean | `false` | Allow WebSocket upgrades through mediated egress. |
| `network.http.maxHttpBodyBytes` | number or null | `null` | Maximum intercepted request body size. Null uses Gondolin's default (64 MiB). |
| `network.http.maxHttpResponseBodyBytes` | number or null | `null` | Maximum buffered upstream response body size. Null uses Gondolin's default (64 MiB). |
| `network.http.replaceSecretsInQuery` | boolean | `false` | Also substitute secret placeholders in URL query strings. |
| `network.http.secretPlaceholderMode` | `"shared"`, `"unique"` | `"shared"` | Shared marker placeholders or fully random per-secret placeholders. |
| `network.http.secretMarkerEnv` | string or null | `"GONDOLIN_SECRET"` in shared mode, `null` in unique mode | Guest environment variable exposing the shared secret marker. Must be null in unique mode. |
| `network.http.policyFile` | string or null | `null` | Path to a Gondolin tier-2 HTTP policy file (`.js`, `.mjs`, `.ts`). `~` expands. |
| `network.dns.mode` | `"synthetic"`, `"trusted"`, `"open"`, or null | `null` | DNS mode. Null uses Gondolin's default `synthetic`. |
| `network.dns.trustedServers` | string array | `[]` | Upstream IPv4 resolvers for trusted mode. |
| `network.dns.syntheticIPv4` | string or null | `null` | Synthetic IPv4 address for synthetic DNS. |
| `network.dns.syntheticIPv6` | string or null | `null` | Synthetic IPv6 address for synthetic DNS. |
| `network.dns.syntheticTtlSeconds` | number or null | `null` | Synthetic DNS TTL in seconds. |
| `network.dns.syntheticHostMapping` | `"single"`, `"per-host"`, or null | `null` | Synthetic host mapping. SSH egress and `tcp.hosts` require `synthetic` mode and `per-host` when DNS fields are set. |
| `network.tcp.hosts` | object of strings | `{}` | Guest `HOST[:PORT]` to upstream `HOST:PORT` TCP mappings. Requires network enabled. |
| `network.secrets` | object | `{}` | Map of secret env var names to `{ fromEnv, hosts, placeholder }`. `fromEnv` defaults to the secret name. `hosts` is required and non-empty. `placeholder` is an optional fixed placeholder. |

### `ssh`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `ssh.access.enabled` | boolean | `false` | Enable SSH access to the guest and a host-local forwarder. |
| `ssh.access.user` | string | `"root"` | Guest SSH user. The user must exist in the guest image. |
| `ssh.access.listenHost` | string | `"127.0.0.1"` | Host interface for the SSH forwarder. |
| `ssh.access.listenPort` | integer 0–65535 | `0` | Host port for the forwarder. `0` picks an ephemeral port. |
| `ssh.egress.enabled` | boolean | `false` | Enable SSH egress. Requires `network.enabled: true`. |
| `ssh.egress.allowedHosts` | string array | `[]` | Host patterns allowed over SSH. Required non-empty when egress is enabled. Supports `HOST:PORT` entries. |
| `ssh.egress.agentEnv` | string or null | `null` | Host environment variable naming the ssh-agent socket. Rejected when remote is enabled. |
| `ssh.egress.knownHostsFile` | string or null | `null` | OpenSSH known_hosts file used to verify upstream host keys. `~` expands. |
| `ssh.egress.credentials` | object | `{}` | Map of host pattern to `{ username, privateKeyFile, passphraseEnv }`. `privateKeyFile` is required and expands `~`. `passphraseEnv` is an optional host environment variable name. |
| `ssh.egress.execPolicy.mode` | `"default"`, `"deny"`, `"allow"`, `"git"` | `"git"` | SSH exec policy. `"default"` and `"allow"` use Gondolin's default. `"deny"` denies all. `"git"` allows only git upload-pack and optionally receive-pack. |
| `ssh.egress.execPolicy.repositories` | string array | `["*"]` | Git repository allowlist for `"git"` policy. `"*"` allows all repositories. |
| `ssh.egress.execPolicy.allowPush` | boolean | `false` | Allow `git-receive-pack` in `"git"` policy. |

### `remote`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `remote.enabled` | boolean | `false` | Run `gondolind` on another machine using `native.remote: true`. |
| `remote.command` | string array | `[]` | Required argv that starts `gondolind` on the remote machine. Entries cannot be empty. |

### `ingress`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `ingress.enabled` | boolean | `false` | Enable the host ingress gateway. |
| `ingress.listenHost` | string | `"127.0.0.1"` | Host interface for the gateway. |
| `ingress.listenPort` | integer 0–65535 | `0` | Host port for the gateway. `0` picks an ephemeral port. |
| `ingress.allowWebSockets` | boolean | `false` | Allow WebSocket upgrades through the gateway. |
| `ingress.routes` | array | `[]` | Routes passed to `vm.setIngressRoutes()`: `{ prefix, port, stripPrefix }`. `prefix` starts with `/` and contains no whitespace. `port` is 1–65535. `stripPrefix` defaults to true. |

## Nix integration

`home-manager/pi/default.nix` exposes:

```nix
dotfiles.pi.gondolinSandbox = {
  enable = true;
  config = {
    mounts = [ "~/src" ];
    network.enabled = true;
    network.http.allowedHosts = [ "api.github.com" "*.npmjs.org" ];
    network.secrets.GITHUB_TOKEN = {
      fromEnv = "GITHUB_TOKEN";
      hosts = [ "api.github.com" ];
    };
  };
};
```

When enabled, the module builds the package with `pkgs.importNpmLock.buildNodeModules`, adds it to `programs.pi-coding-agent.settings.packages`, and writes `~/.config/pi/gondolin-sandbox.json`. The `@earendil-works/gondolin` SDK dependency stays in `gondolin-sandbox/package.json`, while the CLI is added to `dotfiles.mise.tools` as `npm:@earendil-works/gondolin` using the same version from that `package.json`. `programs.pi-coding-agent.extraPackages` also gets a `gondolin` wrapper for the mise shim. On Linux, `pkgs.qemu` is installed through `home.packages` by `home-manager/qemu/default.nix` so the QEMU fallback is managed by Home Manager instead of the system package manager.

`dotfiles.pi.gondolinSandbox.enable` and `dotfiles.pi.extensions.bash-sandbox.enable` are mutually exclusive. Both override the same Pi tools. Disable `bash-sandbox` when enabling the Gondolin sandbox.

The package is disabled by default so an existing nono workspace keeps working until it is ready to switch.

## Tests

Run the offline suite from the repository root:

```sh
PI_TEST_PACKAGE_DIR=/path/to/pi-coding-agent \
  node --test --import ./home-manager/pi/extensions/tests/register.mjs \
  "home-manager/pi/gondolin-sandbox/tests/*.test.ts"
```

The offline suite uses an injected fake VM and a fake supervisor process. It covers config validation, `~` expansion, same-path mounts, network and SSH option mapping, secrets, remote options, shared VM across clients, auto-start retry, restart, busy and force stop, slash commands and tool routing.

The real VM integration test is opt-in:

```sh
PI_GONDOLIN_INTEGRATION=1 \
PI_TEST_PACKAGE_DIR=/path/to/pi-coding-agent \
  node --test --import ./home-manager/pi/extensions/tests/register.mjs \
  "home-manager/pi/gondolin-sandbox/tests/*.test.ts"
```

It requires a working Gondolin daemon and VM backend. It checks two clients sharing one VM, file reads and writes, same-path mounts, mount hide and readonly policies, guest environment, network disabled, HTTP allowlist, HTTP policy file, secrets substitution, TCP host mapping, ingress, SSH access, a remote daemon command, stop, supervisor respawn and a fresh VM.

## Limitations

- Gondolin supports HTTP/1.1 only, no HTTP/2 or HTTP/3, no QUIC or WebRTC, and UDP only for DNS.
- The default guest image is minimal Alpine. Packages and compilers need a custom image.
- Mounts are fixed at VM start. A session in an unmounted directory cannot share an already running VM.
- `grep`, `find` and `ls` use `vm.fs` walks. They skip `.git` and `node_modules` and do not implement full `.gitignore` semantics. Use `bash` with guest tools for large searches.
- `read` loads the whole file through `vm.fs.readFile()` before Pi applies line and byte truncation.
- Other extensions and MCP tools run on the host. This package does not constrain them.
- File mutations from concurrent sessions are not serialized across Pi processes.
- Gondolin has no full memory snapshot and no complete CPU or memory resource governance.
- The supervisor stays alive until `/sandbox stop`, supervisor failure, or system shutdown. Pi exit does not stop it.

See [DESIGN.md](DESIGN.md) for the design decisions and component boundaries.
