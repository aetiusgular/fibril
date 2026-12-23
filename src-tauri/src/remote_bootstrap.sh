set -eu
OWN_UMASK=$(umask)
umask 077
BASE="$HOME/.fibril-host"
ENTRY="$BASE/bin/fibril-host"
PROGRAM=@@PROGRAM@@
NODE=@@NODE@@
UPDATE=${FIBRIL_HOST_UPDATE:-0}
HOST_PORT=${FIBRIL_HOST_PORT:-@@PORT@@}
fail() { echo "$1" >&2; exit 1; }

INSTALLED=0
if [ -x "$ENTRY" ]; then
  INSTALLED=1
  # Nothing runs there now, so nothing is interrupted by the newer program.
  if [ "$("$ENTRY" program 2>/dev/null || true)" != "$PROGRAM" ] && "$ENTRY" idle >/dev/null 2>&1; then UPDATE=1; fi
fi

if [ "$INSTALLED" = 0 ] || [ "$UPDATE" = 1 ]; then
  case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) fail 'Chats can run on Linux and macOS machines.' ;; esac
  case "$(uname -m)" in arm64|aarch64) ARCH=arm64 ;; x86_64|amd64) ARCH=x64 ;; *) fail 'This machine needs an x64 or arm64 processor.' ;; esac
  case "$OS-$ARCH" in
@@NODE_SHA256@@
  esac
  mkdir -p "$BASE/node" "$BASE/program" "$BASE/bin"
  TMP=$(mktemp -d "$BASE/.install.XXXXXXXX")
  trap 'rm -rf "$TMP"' EXIT
  trap 'exit 130' HUP INT TERM

  NODE_NAME="node-v$NODE-$OS-$ARCH"
  if [ ! -x "$BASE/node/$NODE_NAME/bin/node" ]; then
    URL="https://nodejs.org/dist/v$NODE/$NODE_NAME.tar.gz"
    if command -v curl >/dev/null 2>&1; then
      curl --proto '=https' --proto-redir '=https' -fLsS --connect-timeout 15 --max-time 240 "$URL" -o "$TMP/node.tar.gz" || fail "This machine could not download Node from nodejs.org."
    elif command -v wget >/dev/null 2>&1; then
      wget --https-only --timeout=240 -q -O "$TMP/node.tar.gz" "$URL" || fail "This machine could not download Node from nodejs.org."
    else
      fail 'Install curl or wget on this machine and connect again.'
    fi
    if command -v shasum >/dev/null 2>&1; then
      ACTUAL=$(shasum -a 256 "$TMP/node.tar.gz" | awk '{print $1}')
    elif command -v sha256sum >/dev/null 2>&1; then
      ACTUAL=$(sha256sum "$TMP/node.tar.gz" | awk '{print $1}')
    else
      fail 'Install shasum or sha256sum on this machine and connect again.'
    fi
    [ "$NODE_SHA256" = "$ACTUAL" ] || fail 'The Node download does not match its checksum.'
    mkdir "$TMP/node"
    tar -xzf "$TMP/node.tar.gz" -C "$TMP/node"
    [ "$("$TMP/node/$NODE_NAME/bin/node" --version 2>/dev/null || true)" = "v$NODE" ] || fail "Node $NODE does not run on this machine. On Linux it needs glibc 2.28 or newer."
    # Only the program itself is needed, not npm and the headers.
    mkdir -p "$TMP/keep/bin"
    mv "$TMP/node/$NODE_NAME/bin/node" "$TMP/keep/bin/node"
    mv "$TMP/node/$NODE_NAME/LICENSE" "$TMP/keep/LICENSE"
    rm -rf "$BASE/node/$NODE_NAME"
    mv "$TMP/keep" "$BASE/node/$NODE_NAME"
  fi

  if [ ! -f "$BASE/program/$PROGRAM/host.mjs" ]; then
    # macOS had only -D for a long time.
    if [ "$(printf 'b2s=' | base64 -d 2>/dev/null || true)" = ok ]; then DECODE=-d; else DECODE=-D; fi
    mkdir "$TMP/program"
    base64 "$DECODE" > "$TMP/program.tar.gz" <<'FIBRIL_PROGRAM'
@@ARCHIVE@@
FIBRIL_PROGRAM
    tar -xzf "$TMP/program.tar.gz" -C "$TMP/program"
    [ -f "$TMP/program/host.mjs" ] || fail 'The host program did not arrive complete.'
    # Another setup may have put the same program there meanwhile.
    mv "$TMP/program" "$BASE/program/$PROGRAM" 2>/dev/null || [ -f "$BASE/program/$PROGRAM/host.mjs" ] || fail 'The host program could not be put in place.'
  fi

  # A running host is stopped before the launcher points to the new program.
  if [ "$INSTALLED" = 1 ]; then "$ENTRY" service uninstall >/dev/null; fi
  cat > "$TMP/launcher" <<SH
#!/bin/sh
set -eu
BASE=\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)
exec "\$BASE/node/$NODE_NAME/bin/node" "\$BASE/program/$PROGRAM/host.mjs" "\$@"
SH
  chmod 700 "$TMP/launcher"
  mv "$TMP/launcher" "$ENTRY"
  for OLD in "$BASE"/program/* "$BASE"/node/*; do
    case "$OLD" in "$BASE/program/$PROGRAM" | "$BASE/node/$NODE_NAME") ;; *) rm -rf "$OLD" ;; esac
  done
fi

# The setup's own files are private. What chats make here follows the person's own mask.
"$ENTRY" service install --port "$HOST_PORT" --umask "$OWN_UMASK" >/dev/null
"$ENTRY" connection-info
