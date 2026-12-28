# Gondolin machines

Experimental Pi Roam machine plugin for locally managed Gondolin VMs. The server owns one VM per configured machine; the server and session workers connect to it through Gondolin session IPC and `pi-env`. Its source is managed in this dotfiles repository. Treat it as a prototype, not a production security boundary.

The settings screen covers memory, CPUs, ordered HTTP network policy, image, VMM, rootfs mode and size, mounts, environment and startup timeout. Other Gondolin options are not yet exposed; remote engines are intentionally excluded. Networking is enabled, but HTTP(S) egress defaults to deny; defaults include no host mounts. A machine must be explicitly started; settings can be saved only while it is stopped. Stopping the VM disconnects sessions and guest data can be lost. Persist data explicitly using a host mount and understand that a writable mount lets the guest modify that host directory. Environment values are ordinary settings, not a secret store.

The test server can create and reach the machine. A testServer/testHarness end-to-end test covers a session agent, Work admission and revocation, and the read tool accessing a real VM. The harness worker runs in the test process; a production separate-worker end-to-end test remains to be completed. Gondolin IPC is a capability reachable by processes allowed to access its socket; Pi Roam admission checks do not provide strong isolation between processes running as the same OS user. The host's other Pi Roam tools and services are outside this VM.

## Permissions

- **Management:** Only Pi owners can create machines, read their configuration,
  change settings or start and stop a VM, with or without host mounts or a custom image.
- **Use:** Standard Machine Use and Work grants control access to the assigned
  environment, including mounted files. Review those grants before sharing.
- Pi Roam itself handles moving, hiding and removing the Machine entry. These
  operations require Admin at the place; workspace Admin is not Pi ownership.

## HTTP(S) policy

Choose the default action, then add ordered allow or deny rules. The first matching
rule wins; when none matches, the default applies. Each rule contains a nonempty
AND/OR group, which may contain conditions and further groups (up to four levels).
Host matching supports exact, domain including subdomains, subdomain only, and
`*` wildcard. Host comparisons are case-insensitive and normalize IDN and DNS
root dots. Wildcard patterns use ASCII labels (use punycode for IDN patterns). Method comparisons are case-sensitive; protocol is HTTP or HTTPS, and
port is the effective numeric port (80 for HTTP and 443 for HTTPS by default).

Path conditions support exact, directory and prefix matching, excluding the query
string. If any path condition is configured, **all percent-encoded request paths**
are rejected rather than falling through to an allow rule. This includes encoded
UTF-8 characters, even when the path condition is in a rule that otherwise would
not match; percent-encoding in the query string is unaffected. The HTTP hook sees URLs
after Gondolin and URL parsing; intermediaries and origin servers can interpret
paths differently. These rules cannot replace application-level authorization.

The editor supports up to 256 rules, 32 children per group and 1024 total condition
nodes. Gondolin also blocks internal destination IP ranges, even when a rule allows
the request. HTTP(S) rules do not restrict what an allowed upstream service does
on the guest's behalf. WebSocket frames after the handshake are not inspected.
Settings can be changed only while the VM is stopped. The local policy preview
does not perform DNS resolution or check actual connectivity or Gondolin
internal-IP restrictions; it is not a network test.

## Test

Node >=22.19, the platform requirements of Gondolin, and a compatible `pi-env` binary are needed. Install with `npm install --ignore-scripts`, then:

```sh
PI_ENV_BINARY=/absolute/path/to/pi-env npm test
```

The integration tests boot local guests, copy the specified binary into `/tmp`, check shared file operations, command execution and PTY output, and verify a separate OS process can use Gondolin session IPC to start pi-env and execute a command in the same guest. Set the binary to one matching the **guest**, not necessarily the host. If the binary is absent the test is skipped. The test can download guest assets and may require a working Gondolin backend. Guest files are not guaranteed to persist after shutdown.

## Architecture and limitations

`src/local-vm.js` owns one VM and starts one `pi-env serve` per connection, using Gondolin binary stdin/stdout. Concurrent initial starts share a promise; closing the manager stops its channels and VM. HTTP(S) requests are evaluated against ordered allow/deny rules, with a default action of deny. Gondolin's internal address restrictions remain in force. This is not proof that all egress or host access is blocked; network and isolation controls must be independently designed and tested. The settings UI can configure host mounts; new mount rows default to read-only.

Gondolin session IPC can be used from a separate process via `findSession` and `connectToSession`; this avoids assuming a new IPC broker is necessary. The prototype includes a `Connection` transport, a machine kind and server/worker facets. It must enforce authorization at each connection, assess Gondolin IPC socket access and prevent host fallback, clean up across reloads/crashes and validate configuration. The experimental test client is not a production transport. Additional tests must cover cancellation, large streams, multiple workers, credential handling, guest restarts, persistence, terminal reattachment and security restrictions. No production-ready guarantee is made.

## Current local VM options (prototype)

`LocalVm` accepts a restricted declarative subset: `piEnvPath`, `memory`, `cpus`, `image`, `vmm`, `rootfs` (`mode`, `size`), `env`, `startTimeoutMs`, `networkPolicy`, and `mounts` (`host`, `guest`, `readOnly`). Unknown settings, including `native`, are rejected. Networking is always enabled. `networkPolicy` defaults to deny, and its first matching HTTP(S) rule determines the action. Rules combine nested AND/OR groups; Gondolin continues to block internal IP ranges. These rules do not inspect WebSocket frames after the handshake or govern explicitly configured SSH or TCP mappings (which this plugin does not expose). A writable host mount exposes changes to the host; a read-only mount was verified in an integration test. The settings UI exposes these options but does not cover all Gondolin options.

The IPC adapter in `src/transport.js` implements Pi Roam's byte transport using Gondolin's session API. Its tests exercise a real pi-env Connection, a 1 MiB binary round trip, aborts, chunk ACK handling and failure reporting. The test resolves pi-env from the local dependencies; `PI_ENV_MODULE` can override its entry path.
