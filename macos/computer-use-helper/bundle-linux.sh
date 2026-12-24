#!/bin/bash
# Builds the computer use helper for Linux and puts it, with a cua-driver you
# checked yourself, where Fibril looks for it: <prefix>/lib/fibril/computer-use
# beside <prefix>/bin/fibril. Nothing is signed or installed system-wide.
#
#   CUA_DRIVER_BIN=/path/to/verified/cua-driver \
#   macos/computer-use-helper/bundle-linux.sh <prefix>
#
# A debug build of Fibril also takes the folder from FIBRIL_COMPUTER_USE_HELPER.
set -euo pipefail

prefix="${1:-}"
if [ -z "$prefix" ] || [ ! -x "${CUA_DRIVER_BIN:-}" ]; then
  echo "usage: CUA_DRIVER_BIN=/path/to/cua-driver $0 <prefix>" >&2
  exit 2
fi
here="$(cd "$(dirname "$0")" && pwd)"
out="$prefix/lib/fibril/computer-use"
cargo build --release --locked --manifest-path "$here/Cargo.toml"
mkdir -p "$out"
install -m 755 "${CARGO_TARGET_DIR:-$here/target}/release/fibril-computer-use-helper" "$out/"
install -m 755 "$CUA_DRIVER_BIN" "$out/cua-driver"
echo "Built $out"
