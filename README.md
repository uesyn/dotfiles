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
