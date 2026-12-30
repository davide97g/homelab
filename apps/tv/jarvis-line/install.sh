#!/bin/sh
# Installs the line and (re)starts it. A push to main does it by itself (hosts/debian/box-deploy);
# by hand, from the Mac: ./install.sh
set -eu
cd "$(dirname "$0")"
HOST="${1:-homelab}"
if [ "$HOST" != local ]; then
  COPYFILE_DISABLE=1 tar cf - --exclude __pycache__ . | ssh "$HOST" 'd=$(mktemp -d) && tar xf - -C "$d" && sh "$d/install.sh" local; code=$?; rm -rf "$d"; exit $code'
  exit
fi
mkdir -p ~/ops/jarvis-line ~/ops/jarvis-call ~/.config/systemd/user
install -m 0644 line.py hook.py build.sh ~/ops/jarvis-line/
install -m 0644 CLAUDE.md ~/ops/jarvis-call/
install -m 0644 jarvis-line.service ~/.config/systemd/user/
[ -x ~/ops/jarvis-line/hassmic-host ] || sh ~/ops/jarvis-line/build.sh
systemctl --user daemon-reload
systemctl --user enable -q jarvis-line
systemctl --user restart jarvis-line
