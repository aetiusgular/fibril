#!/usr/bin/env bash
# Installs one Fibril package on a clean system, starts it as an ordinary user
# on a virtual screen and takes a picture. Run it in a throwaway container:
#
#   docker run --rm -v "$PWD/out:/out" -v "$PWD/scripts:/scripts:ro" ubuntu:24.04 \
#     bash /scripts/try-linux-package.sh deb|rpm|AppImage
set -euo pipefail

kind="${1:?deb, rpm or AppImage}"
. /etc/os-release
name="$ID-$VERSION_ID-$kind"
package="$(ls /out/Fibril-*."$kind")"

if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  if [ "$kind" = deb ]; then
    # The package alone first: it has to name everything it needs.
    apt-get install -y -qq --no-install-recommends "$package" >/dev/null
  else
    apt-get install -y -qq --no-install-recommends libwebkit2gtk-4.1-0 >/dev/null
  fi
  libs="$(command -v fibril >/dev/null && ldd "$(command -v fibril)" | grep 'not found' || true)"
  apt-get install -y -qq --no-install-recommends xvfb dbus-x11 imagemagick x11-apps procps >/dev/null
else
  if [ "$kind" = rpm ]; then
    dnf install -y -q "$package" >/dev/null
  else
    dnf install -y -q webkit2gtk4.1 >/dev/null
  fi
  libs="$(command -v fibril >/dev/null && ldd "$(command -v fibril)" | grep 'not found' || true)"
  dnf install -y -q xorg-x11-server-Xvfb dbus-x11 ImageMagick xwd procps-ng >/dev/null
fi
[ -z "$libs" ] || { echo "Missing libraries: $libs"; exit 1; }

useradd -m tester
start=fibril
if [ "$kind" = AppImage ]; then
  install -m 755 "$package" /home/tester/Fibril.AppImage
  # A container has no FUSE.
  start="env APPIMAGE_EXTRACT_AND_RUN=1 /home/tester/Fibril.AppImage"
elif [ ! -s /usr/share/doc/fibril/NOTICE ]; then
  echo "The package has no NOTICE"
  exit 1
fi

runuser -u tester -- env HOME=/home/tester START="$start" bash -c '
  cd
  Xvfb :9 -screen 0 1280x800x24 >/dev/null 2>&1 &
  sleep 2
  export DISPLAY=:9
  dbus-launch --exit-with-session $START >app.log 2>&1 &
  sleep 25
  xwd -root -silent -out shot.xwd
  pgrep -u tester -x fibril >/dev/null || { echo "Fibril is not running"; tail -30 app.log; exit 1; }
  pgrep -u tester -f WebKitWebProcess >/dev/null || { echo "No page"; tail -30 app.log; exit 1; }
  tail -5 app.log
'
convert="$(command -v magick || command -v convert)"
"$convert" "xwd:/home/tester/shot.xwd" "/out/shots/$name.png"
colors="$("$convert" "/out/shots/$name.png" -format '%k' info:)"
echo "$name runs, $colors colors on screen"
[ "$colors" -gt 50 ] || { echo "The window is empty"; exit 1; }
