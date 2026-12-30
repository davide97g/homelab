#!/bin/sh
# Copies the line to the mini PC and (re)starts it. Run from the Mac: ./install.sh
set -eu
cd "$(dirname "$0")"
HOST="${1:-homelab}"
ssh "$HOST" 'mkdir -p ~/ops/jarvis-line ~/ops/jarvis-call ~/.config/systemd/user'
scp -q line.py hook.py build.sh "$HOST:ops/jarvis-line/"
scp -q CLAUDE.md "$HOST:ops/jarvis-call/"
scp -q jarvis-line.service "$HOST:.config/systemd/user/"
ssh "$HOST" '[ -x ~/ops/jarvis-line/hassmic-host ] || sh ~/ops/jarvis-line/build.sh
systemctl --user daemon-reload && systemctl --user enable -q jarvis-line && systemctl --user restart jarvis-line'
