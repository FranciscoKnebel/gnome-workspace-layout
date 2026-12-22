#!/usr/bin/env bash
set -euo pipefail

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
esbuild test/preferences.gjs.mjs --bundle --format=esm --platform=neutral \
  --external:gi://\* --external:cairo --outfile="$workdir/test.mjs"
cd "$workdir"
GDK_DEBUG=no-portals HOME="$workdir" XDG_CONFIG_HOME=relative-config XDG_DATA_HOME=relative-data \
  GSETTINGS_BACKEND=memory GIO_USE_VFS=local GTK_A11Y=none \
  timeout 30s dbus-run-session -- gjs -m "$workdir/test.mjs"
