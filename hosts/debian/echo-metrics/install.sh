#!/usr/bin/env bash
# scp -r hosts/debian/echo-metrics homelab:/tmp/ && ssh homelab 'bash /tmp/echo-metrics/install.sh'
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/ops/echo-metrics" "$HOME/ops/metrics" "$HOME/.config/systemd/user"
install -m 0755 "$here/echo-metrics.py" "$HOME/ops/echo-metrics/"
install -m 0644 "$here/echo-metrics.service" "$here/echo-metrics.timer" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now echo-metrics.timer
systemctl --user start echo-metrics.service
cat "$HOME/ops/metrics/echo.prom"
