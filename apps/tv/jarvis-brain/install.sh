#!/bin/sh
# Copies the brain to the mini PC and (re)starts it. Run from the Mac: ./install.sh
set -eu
cd "$(dirname "$0")"
HOST="${1:-homelab}"
ssh "$HOST" 'mkdir -p ~/ops/jarvis-brain ~/.config/systemd/user'
scp -q brain.py jobs.py home.py "$HOST:ops/jarvis-brain/"
scp -q jarvis-brain.service "$HOST:.config/systemd/user/"
ssh "$HOST" 'systemctl --user daemon-reload && systemctl --user enable -q jarvis-brain && systemctl --user restart jarvis-brain && sleep 1 && curl -fsS http://127.0.0.1:18790/healthz'
