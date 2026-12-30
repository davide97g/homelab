#!/bin/sh
# Installs the brain and (re)starts it. A push to main does it by itself (hosts/debian/box-deploy);
# by hand, from the Mac: ./install.sh
set -eu
cd "$(dirname "$0")"
HOST="${1:-homelab}"
if [ "$HOST" != local ]; then
  COPYFILE_DISABLE=1 tar cf - --exclude __pycache__ . | ssh "$HOST" 'd=$(mktemp -d) && tar xf - -C "$d" && sh "$d/install.sh" local; code=$?; rm -rf "$d"; exit $code'
  exit
fi
mkdir -p ~/ops/jarvis-brain ~/.config/systemd/user
install -m 0644 brain.py jobs.py home.py diagnose.py ~/ops/jarvis-brain/
install -m 0644 jarvis-brain.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable -q jarvis-brain
systemctl --user restart jarvis-brain
sleep 1
curl -fsS http://127.0.0.1:18790/healthz
