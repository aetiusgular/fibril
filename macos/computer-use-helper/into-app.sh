#!/bin/bash
# Puts "Fibril Computer Use.app" into a built Fibril.app and signs both with
# one identity, which is what the helper asks of the Fibril it answers.
#
#   CUA_DRIVER_BIN=/path/to/verified/cua-driver \
#   FIBRIL_HELPER_IDENTITY="Apple Development: You (TEAMID)" \
#   macos/computer-use-helper/into-app.sh /path/to/Fibril.app
#
# The app keeps the entitlements it was built with.
set -euo pipefail

app="${1:-}"
if [ ! -d "$app/Contents/MacOS" ] || [ -z "${FIBRIL_HELPER_IDENTITY:-}" ]; then
  echo "usage: CUA_DRIVER_BIN=... FIBRIL_HELPER_IDENTITY=... $0 <Fibril.app>" >&2
  exit 2
fi
here="$(cd "$(dirname "$0")" && pwd)"
out="$app/Contents/Helpers"
mkdir -p "$out"
"$here/bundle.sh" "$out"
# The helper is signed with this certificate too, found by its exact name.
sha1="$(security find-identity -v -p codesigning | awk -v want="\"$FIBRIL_HELPER_IDENTITY\"" '
  { sha = $2; name = $0; sub(/^ *[0-9]+\) [0-9A-Fa-f]+ /, "", name); if (name == want) print sha }' | head -1)"
codesign --force --options runtime --timestamp=none --preserve-metadata=entitlements --sign "$sha1" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
