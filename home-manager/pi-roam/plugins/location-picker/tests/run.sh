#!/bin/sh
set -eu
cd "$(dirname "$0")/../../studio"
source_dir=$(cd ../location-picker && pwd)
export source_dir
sh tests/with-roam.sh sh -ec '
  cp -R "$source_dir" plugins/location-picker
  tsc --noEmit
  node --import @earendil-works/pi-roam/v1/testing/register --test plugins/location-picker/tests/browser.mjs
'
