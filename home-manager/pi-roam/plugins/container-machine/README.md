# Container machines

In Settings → Machines → New → Container machine, choose Docker, Podman or Apple container, then a **running Linux container**. Review the mounts, networks and published ports before granting access. Leave User blank for the container default; the initial folder defaults to the image's working directory or `/`. Test the connection, then save. Creating or updating a machine checks the connection again and stores the working directory as resolved inside the container. Select the machine and folder for a session as with SSH. Sessions on the same machine share its filesystem and processes.

The plugin never creates, starts, stops or removes a container. Configure images, volumes, bind mounts, ports and networks externally. Starting the same container again permits reconnection. A replacement needs explicit reselection, testing and saving: the plugin checks ID and creation time on each new channel. Apple IDs can be reused; don't replace containers during attachment. Existing sessions may need their folder changed after retargeting.

## Requirements and trust

- The Pi server **and session workers** need the selected CLI on PATH, with the same runtime context and permissions. Use a trusted local engine and trusted containers. The plugin inherits the CLI environment; it does not manage contexts or credentials.
- Linux x86_64 or arm64, `sh`, `uname`, `mkdir`, `cat`, `chmod`, `id`, `stat -c`, `mktemp`, `mv -T`, `rm` and one of `sha256sum`, `shasum` or `openssl` in the container. The cache must be writable and allow execution. The selected user needs access to the working directory. Some Pi tools additionally require bash and a writable home. Minimal/distroless images may not work.
- Test and normal connections cache the Linux binary as `~/.cache/pi-roam/bin/pi-env-<SHA256>` inside the container. If a private cache cannot be created there, the fallback is `/tmp/pi-roam-cache-<uid>`. A bind-mounted home can persist this file on the host. Every launch verifies the digest and ownership/mode. Missing or damaged binaries are uploaded via `exec -i` to a temporary file, verified, then atomically renamed. No SSH daemon or control port is needed.
- Different versions coexist so active sessions can still start subprocesses. After disconnecting all sessions, old `pi-env-<SHA256>` files may be removed manually; the next connection restores the required version.

## Permissions

- **Management:** Only Pi owners can create machines, read their configuration,
  discover and test containers or change a machine’s settings, including its working directory.
- **Use:** Standard Machine Use and Work grants control access to the assigned
  environment, including mounted files. Review those grants before sharing.
- Pi Roam itself handles moving, hiding and removing the Machine entry. These
  operations require Admin at the place; workspace Admin is not Pi ownership.

## Runtime support

- Docker on Linux tested. Podman and Apple container adapters are experimental; inspect formats and user options may vary by CLI version.

## Development

Install development dependencies with `npm install --ignore-scripts`. Run `npm run check` and `npm test`. For integration tests, set `TEST_CONTAINER` to the **full Docker ID of a disposable running test container**. Tests write under `/tmp`. Also set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` for the Settings page test. Tests do not manage the container lifecycle.
