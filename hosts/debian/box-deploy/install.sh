#!/usr/bin/env bash
# Run on the box, as davide (no sudo):
#   scp -r hosts/debian/{box-deploy,ci-gate} homelab:/tmp/ && ssh homelab 'bash /tmp/box-deploy/install.sh'
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/ops/box-deploy" "$HOME/ops/ci-gate" "$HOME/ops/metrics" "$HOME/.config/systemd/user"
install -m 0755 "$here/box-deploy.sh" "$HOME/ops/box-deploy/"
install -m 0755 "$here/../ci-gate/ci-gate.py" "$HOME/ops/ci-gate/"
install -m 0644 "$here/homelab-box-deploy.service" "$here/homelab-box-deploy.timer" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
"$HOME/ops/box-deploy/box-deploy.sh" --status
systemctl --user enable --now homelab-box-deploy.timer
