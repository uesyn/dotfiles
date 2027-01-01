#!/bin/sh
# Run against the same public SDK as Home Manager, without patching npm's
# (older, also labelled 1.12.0) package or replacing a developer's install.
set -eu
src=$(cd "$(dirname "$0")/.." && pwd)
roam=${PI_ROAM_UNWRAPPED:-$(nix --extra-experimental-features 'nix-command flakes' build "$src/../../../..#pi-roam-unwrapped" --no-link --print-out-paths)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$src"
mkdir -p "$work/studio/node_modules"
cp -R plugins review-sdk tests tsconfig.json README.md package*.json LICENSE "$work/studio/"
# The remote fixtures copy these roots. Don't give cp() a symlink to a checkout.
for name in container-machine gondolin-machine; do
    [ -d "../$name" ] || continue
    mkdir "$work/$name"
    for file in "$src/../$name"/*; do
        case ${file##*/} in
            node_modules) ln -s "$file" "$work/$name/" ;;
            test) ;;
            *) cp -R "$file" "$work/$name/" ;;
        esac
    done
done
for dep in "$src"/node_modules/*; do
    if [ "${dep##*/}" != '@earendil-works' ]; then ln -s "$dep" "$work/studio/node_modules/"; fi
done
ln -s "$roam/node_modules/@earendil-works" "$work/studio/node_modules/"
cd "$work/studio"
PATH="$src/node_modules/.bin:$PATH" "$@"
