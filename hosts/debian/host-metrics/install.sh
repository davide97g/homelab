#!/usr/bin/env bash
# scp -r hosts/debian/host-metrics homelab:/tmp/ && ssh homelab 'bash /tmp/host-metrics/install.sh'
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/ops/host-metrics" "$HOME/.config/systemd/user"
install -m 0755 "$here/host-metrics.sh" "$here/unit-cpu.sh" "$HOME/ops/host-metrics/"
install -m 0644 "$here"/{host-metrics,unit-cpu}.{service,timer} "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now host-metrics.timer unit-cpu.timer
systemctl --user start host-metrics.service unit-cpu.service
grep -v '^#' "$HOME/ops/metrics/host.prom" "$HOME/ops/metrics/units.prom"
