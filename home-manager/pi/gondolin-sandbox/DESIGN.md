# Design

## Goal

Route Pi's file and shell tools into a Gondolin micro-VM while multiple Pi sessions share one VM, with explicit lifecycle commands and same-path host mounts.

The package lives at `home-manager/pi/gondolin-sandbox/` because it has an npm dependency on `@earendil-works/gondolin`. The existing `home-manager/pi/extensions/` tree is copied into one Nix store directory without dependencies, so this package uses Pi's local package support through `settings.packages` instead.

## Ownership and state

The VM is not owned by a Pi session. A detached supervisor process owns `VM`, `vm.fs`, `vm.exec`, SSH access, ingress, HTTP hooks and secrets. Each Pi session is an RPC client over a Unix domain socket.

Core data shapes:

- `SandboxConfig`: validated, expanded config. Built once at the supervisor boundary by `parseConfig()`.
- `ResolvedMount`: a config mount with an absolute path used on both host and guest.
- `SupervisorStatus`: VM id, state, mounts, shell path, network summary, SSH and ingress access, supervisor pid, active execs and client count.
- `SandboxClientApi`: the operations the extension needs. `SupervisorClient` implements it over the socket; tests implement it with an in-memory fake.
- `VmLike`: the small VM surface the supervisor uses. Production passes `VM` from `@earendil-works/gondolin`; tests pass a fake VM.

`SandboxSupervisor` has a single `vm` reference, one `startPromise`, one `activeExecs` map and one `mounts` array. Those are the only places that mutate VM lifecycle. The extension never constructs a `VM`.

## Process and RPC lifecycle

1. A routed tool calls `ensure(cwd)`.
2. The client tries the Unix socket. If no supervisor answers, it spawns `src/supervisor.ts` detached with the current config path and environment, then retries the socket.
3. The supervisor binds the socket under a lock file, loads config once, and starts the VM on the first `ensure`.
4. `ensure` mounts configured paths plus the caller's cwd when not covered, creates the VM, starts it, probes `bash`, enables SSH and ingress if configured, and returns status.
5. Concurrent sessions share the same supervisor and VM. `ensure` is single-flight inside the supervisor.
6. A client disconnect aborts only that client's execs. `session_shutdown` disconnects the client and never stops the VM.
7. `/sandbox stop` closes SSH, ingress and the VM, exits the supervisor and removes its socket. The next tool call spawns a new supervisor and VM.
8. `/sandbox restart` stops the supervisor and starts a new one with the caller's environment and current config.

RPC messages are newline-delimited JSON on a mode 0600 socket in a mode 0700 runtime directory. Requests carry an id and method. Responses carry `ok` plus result or error. Exec output is streamed as base64 `data` events before the final response. `exec.cancel` aborts commands owned by the requesting connection. The supervisor refuses stop while execs are active unless `force` is true.

Supervisor startup and debug errors append to `gondolin-<hash>.sock.log` beside the socket. Clients read the tail of that log when socket startup times out.

## Mount model

All mounts use the same absolute path on host and guest. `~` expands with `homedir()`. The extension passes host absolute paths unchanged to `vm.fs`; there is no `/workspace` translation and no system prompt path rewrite.

`resolveMountsForStart()` combines configured mounts with the starting session's cwd when no configured mount covers it. The workspace policy applies only to this automatic mount. Gondolin's mount table is fixed when the VM starts, so a later session whose cwd is outside the table fails closed with a remediation error instead of reading a host path that is not mounted.

Local providers are `RealFSProvider(path)`, optionally wrapped with `ShadowProvider` for `hide` and `ReadonlyProvider` for `readonly`. Remote daemons use `nativeMounts.host(path)` with the same hide and readonly options. Gondolin's remote path check rejects controller-side mounts whose guest path is under the controller's home, temp directory or cwd, so daemon-side mounts are the way to keep host and guest paths identical in remote mode. Mount directories are checked locally for local VMs and by the daemon for remote VMs.

## Tool routing

The extension overrides Pi built-in tools with the same names. It keeps Pi's tool definitions, schemas, truncation, diff rendering, structured outputs and default renderers, and replaces only the operations:

- `read`, `write`, `edit`: `ReadOperations`, `WriteOperations`, `EditOperations` over `fs.*` RPC methods.
- `bash` and `user_bash`: `BashOperations` over `exec.start` and `exec.cancel`.
- `ls` and `find`: `LsOperations` and `FindOperations` over `fs.stat` and `fs.listDir`.
- `grep`: override `execute()` to walk the VM filesystem and read files over the RPC client, because Pi's default grep always runs host `rg`.
- `codemode` calls the registered tools, so its tool calls use the same route.

`grep`, `find` and `ls` are included because the repository enables them by default; leaving them host-side would allow unsandboxed reads. MCP, other extensions and Pi itself stay on the host.

## Configuration boundary

`src/config.ts` owns the schema. External JSON is parsed and validated once into `SandboxConfig`; unknown keys, wrong types and invalid combinations throw `ConfigError`. Path values expand `~` at this boundary.

`src/vm-options.ts` maps `SandboxConfig` and resolved mounts to Gondolin `VMOptions`:

- `network.http` and `network.secrets` build `createHttpHooks()` inputs. A tier-2 policy file is loaded with `djsHooksOptionsFromFile()` and `createDjsHooks()` and combined before `createHttpHooks()` so declarative policy stays in the daemon.
- Secret values and SSH private keys are read from the supervisor environment and files. Only placeholder environment values enter the guest.
- `environment.pass` copies named host variables; the full Pi environment is never passed.
- `network.dns`, `network.tcp` and `ssh.egress` map directly to Gondolin options. SSH exec policy uses `getInfoFromSshExecRequest()` for git-only rules.
- `remote` sets `native.remote`, `native.command` and `native.image`.

The supervisor loads config once at startup. `/sandbox restart` is the explicit reload operation.
