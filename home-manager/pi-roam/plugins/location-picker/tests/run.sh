#!/bin/sh
set -eu
cd "$(dirname "$0")/../../studio"
source_dir=$(cd ../location-picker && pwd)
export source_dir
sh tests/with-roam.sh sh -ec '
  # Use the fixture SDK even when this plugin has its own development install.
  mkdir -p plugins/location-picker
  cp -R "$source_dir"/*.ts "$source_dir"/*.tsx "$source_dir"/*.css "$source_dir"/plugin.json \
    "$source_dir"/tests plugins/location-picker/
  tsc --noEmit
  if [ "${1:-}" = --typecheck ]; then exit 0; fi
  node --import @earendil-works/pi-roam/v1/testing/register --test plugins/location-picker/tests/browser.mjs
' sh "$@"
