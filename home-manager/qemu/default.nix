{ pkgs, lib, ... }:
let
  isLinux = pkgs.stdenv.hostPlatform.isLinux;
in
{
  # Gondolin's fallback VM backend on Linux when krun is unavailable. Pi runs
  # outside nono, so QEMU needs no nono exec grant; keeping it in home.packages
  # makes the same binary available to the shell and the supervisor.
  home.packages = lib.optionals isLinux [ pkgs.qemu ];
}
