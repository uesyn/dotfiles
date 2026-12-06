# syntax=docker/dockerfile:1

# Applies this repository's Home Manager configuration with standalone
# `home-manager`, using the home-manager revision the flake pins. The Ubuntu
# image already ships uid 1000 as `ubuntu` (home `/home/ubuntu`), which matches
# the flake's `builtins.getEnv` defaults for `USER` and `HOME`.

# --- apply ------------------------------------------------------------------

FROM ubuntu:24.04 AS build

# A Docker build has no login shell, so set the values the flake reads instead
# (`homeConfigurations.<user>`, `dotfiles.username`, `dotfiles.homeDirectory`).
ENV USER=ubuntu \
    HOME=/home/ubuntu \
    XDG_CONFIG_HOME=/home/ubuntu/.config \
    XDG_DATA_HOME=/home/ubuntu/.local/share \
    XDG_CACHE_HOME=/home/ubuntu/.cache \
    XDG_STATE_HOME=/home/ubuntu/.local/state \
    PATH=/home/ubuntu/.nix-profile/bin:/nix/var/nix/profiles/default/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -m 0755 /nix \
 && chown ubuntu:ubuntu /nix

USER ubuntu
WORKDIR /home/ubuntu

# Single-user Nix: `ubuntu` owns the store, so no daemon or systemd is needed.
RUN curl -sSfL https://nixos.org/nix/install | sh -s -- --no-daemon

# The classic installer leaves the flakes CLI disabled, and the flake plus
# `home-manager switch` need it. The substituters match the README's cachix
# setup so llm-agents.nix does not rebuild from source. `sandbox` stays at its
# default (`true`) so a runtime that provides the namespaces gets sandboxed
# builds, while `sandbox-fallback` covers the default Docker seccomp profile.
RUN mkdir -p "$XDG_CONFIG_HOME/nix" \
 && cat > "$XDG_CONFIG_HOME/nix/nix.conf" <<'EOF'
experimental-features = nix-command flakes
substituters = https://cache.nixos.org https://nix-community.cachix.org https://numtide.cachix.org
trusted-public-keys = cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY= nix-community.cachix.org-1:mB9FSh9qf2dCimDSUo8Zy7bkq5CX+/rkCWyvRCYg3Fs= numtide.cachix.org-1:2ps1kLBUWjxIneOy1Ik6cQjb41X0iXVXeHigGmycPPE=
EOF

# Build context is the repository root; keep it read-only for the user.
COPY --chown=root:root . /dotfiles

# `#<user>` is literal because the flake names its entry from the environment.
# The pinned CLI builds the module library it was released with.
RUN nix run --impure "/dotfiles#home-manager" -- \
      switch --flake "/dotfiles#${USER}" --impure -b backup --show-trace

# Drop the flake inputs and build-only paths; the generation's GC roots keep
# everything the configuration installed. `programs.home-manager.enable` puts
# the CLI in that profile, so `home-manager switch` still works later.
RUN nix-collect-garbage -d

# --- run --------------------------------------------------------------------

FROM ubuntu:24.04

# Nix uses `/etc/ssl/certs/ca-certificates.crt` for TLS; everything else the
# configuration needs is in its own store closure. `systemd-sysv` provides
# `/sbin/init`, and `--root=/` lets the mask run before any system is booted.
# These units act on the host rather than on the container, so mask them
# instead of letting the boot report them as failed: remounting `/`, loading
# kernel modules, applying sysctl, writing utmp, and a console getty.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates \
      dbus \
      dbus-user-session \
      systemd \
      systemd-sysv \
 && rm -rf /var/lib/apt/lists/* \
 && systemctl --root=/ mask \
      getty.target \
      systemd-modules-load.service \
      systemd-remount-fs.service \
      systemd-sysctl.service \
      systemd-update-utmp-runlevel.service \
      systemd-update-utmp.service

# systemd recognizes the container from `container=docker`. The user manager
# creates `/run/user/1000` at boot because of the linger file below, and
# `systemctl --user` finds it only through `XDG_RUNTIME_DIR`.
ENV USER=ubuntu \
    container=docker \
    HOME=/home/ubuntu \
    SHELL=/home/ubuntu/.nix-profile/bin/zsh \
    XDG_CONFIG_HOME=/home/ubuntu/.config \
    XDG_DATA_HOME=/home/ubuntu/.local/share \
    XDG_CACHE_HOME=/home/ubuntu/.cache \
    XDG_STATE_HOME=/home/ubuntu/.local/state \
    XDG_RUNTIME_DIR=/run/user/1000 \
    PATH=/home/ubuntu/.nix-profile/bin:/nix/var/nix/profiles/default/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

WORKDIR /home/ubuntu

# Copy the store and the home that the generation links into. Both belong to
# uid 1000 so a later `home-manager switch` can still write the store.
COPY --from=build --chown=1000:1000 /nix /nix
COPY --from=build --chown=1000:1000 /home/ubuntu /home/ubuntu
COPY --chown=root:root . /dotfiles

# `docker-compose.yml` mounts a named volume at ~/src. Creating the mount
# point with the account's ownership lets a fresh volume inherit it, so a
# locally built workspace can write the checkout without a startup chown.
# The compose file creates it too, for images built before this layer.
RUN install -d -o ubuntu -g ubuntu /home/ubuntu/src

# `programs.zsh` installed the shell in the new profile.
# The linger file starts the user manager at boot, so `home-manager switch`
# inside the container reaches a running `systemctl --user` as on a desktop.
RUN printf '%s\n' /home/ubuntu/.nix-profile/bin/zsh >> /etc/shells \
 && usermod --shell /home/ubuntu/.nix-profile/bin/zsh ubuntu \
 && mkdir -p /var/lib/systemd/linger \
 && touch /var/lib/systemd/linger/ubuntu

# systemd is PID 1 and needs root, so root stays the default user. Reach the
# configured account with `docker exec --user ubuntu`.
# systemd also needs an existing `/run` and a writable cgroup tree, so start
# the container with one of the two commands in the README.
# SIGRTMIN+3 is the signal systemd shuts down on, so `docker stop` is clean.
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
