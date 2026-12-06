# dotfiles

my dotfiles

## How to use

### Standalone home-manager

```sh
# Install nix
$ curl -sSfL https://artifacts.nixos.org/nix-installer | sh -s -- install --enable-flakes

# Add nix-community cache
$ nix run nixpkgs#cachix -- use nix-community
$ nix run nixpkgs#cachix -- use numtide
```

```sh
$ nix-shell -p git curl home-manager
$ git clone https://github.com/uesyn/dotfiles.git
$ cd ./dotfiles
$ home-manager switch --flake . --impure -b backup --show-trace
```

or init flake

```sh
$ nix-shell -p git curl home-manager
$ mkdir path/to/empty/flake/dir
$ cd path/to/empty/flake/dir
$ nix flake init -t github:uesyn/dotfiles --refresh
```

### Docker

The image runs systemd as PID 1 and applies the whole Home Manager
configuration, so the first build is large and takes several minutes.

```sh
$ docker build -t dotfiles .
```

systemd needs a writable cgroup tree and an existing `/run`, so a plain
`docker run` stops at boot. Use either form below.

```sh
# --privileged gives the container both.
$ docker run --rm -d --name dotfiles --privileged dotfiles
```

```sh
# Without --privileged, provide /run and the cgroup tree yourself.
$ docker run --rm -d --name dotfiles \
    --cgroupns=host \
    --tmpfs /run --tmpfs /run/lock \
    -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
    dotfiles
```

Both forms mount the host cgroup tree read-write, so neither is safe for
untrusted code. systemd runs as root, so enter the account with `docker exec`.

```sh
$ docker exec -it --user ubuntu dotfiles zsh -l
```

The user manager starts at boot, so `systemctl --user` works in that shell.

The image installs single-user Nix for the `ubuntu` user, runs the pinned
standalone `home-manager`, and copies only the resulting store closure into a
clean Ubuntu image.

### Docker Compose

`docker-compose.yml` starts `ghcr.io/uesyn/workspace:latest` with a
`docker:dind` daemon in a second container. The workspace keeps the
non-privileged run above, the daemon runs privileged, and the two share a
named volume at `~/src`, the daemon's socket, and the daemon's network
namespace. `docker` in the workspace therefore reaches that daemon, not a
host one, because the workspace's startup puts the account in the socket's
`docker` group and the daemon accepts that group without root.

A kind cluster created in the workspace runs inside the daemon, and kind
writes a kubeconfig that dials its API server at `localhost`. That address
only answers inside the daemon's network namespace, so the workspace shares
it and `kubectl` reaches the cluster with no port mapping.

Sharing the namespace leaves the workspace without a network identity of its
own, so a `ports:` entry belongs on `docker`, never on the workspace. A
recreate that forces only the daemon leaves the workspace on the stale
namespace, so recreate both, or run `docker compose down` before `up -d`.

```sh
$ docker compose up -d
$ docker compose exec --user ubuntu workspace zsh -l
```

The workspace pulls the published image, and `docker compose pull` updates it.
To build the workspace from this repository's Dockerfile instead, merge the
build file, which adds a `build:` section to the same service.

```sh
$ docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

The first file is the base, so relative paths such as the build context
resolve against the repository root. The build reuses the base's `image:` tag,
so it replaces the pulled image locally until the next `docker compose pull`.

`~/src` starts empty. It and the daemon's images survive `docker compose
down`; `docker compose down -v` deletes both. The two containers see `~/src`
at the same absolute path, so a bind mount a container started inside the
daemon uses resolves to the same files in both.

### Published image

The `docker` workflow builds this Dockerfile on every push to `main` that
changes an image input, and on a manual dispatch of `main`, and pushes the
result to `ghcr.io/uesyn/workspace`. Pull it instead of building locally.

```sh
$ docker pull ghcr.io/uesyn/workspace:latest
```

Each build pushes two tags. `latest` always names the newest build, and
`<YYYY.MM.DD>.<run number>`, for example `2026.03.08.17`, is the calendar
version of that build. Pin the dated tag when you need the image a past run
produced, and take the run number from that run's page.

The workflow builds `linux/amd64` and `linux/arm64` on one runner each and
publishes them as a single manifest list, so a pull selects the host's
architecture.

The workflow authenticates with the run's `GITHUB_TOKEN`, so the repository
needs no secret. The first push creates the package as private, so set its
visibility to public once in the package settings if a pull should not need a
token. Use either image reference with the `docker run` forms above.
