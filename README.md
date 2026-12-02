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

```sh
$ docker build -t dotfiles .
$ docker run --rm -it dotfiles
```

The image installs single-user Nix for the `ubuntu` user, runs the pinned
standalone `home-manager`, and copies only the resulting store closure into a
clean Ubuntu image. The whole configuration is applied, so the first build is
large and takes several minutes.
