#!/usr/bin/env bash
# scp -r hosts/debian/echo-control homelab:/tmp/ && ssh homelab 'bash /tmp/echo-control/install.sh'
# Run it before the hub is deployed: the hub mounts io/, and Docker would create it as root.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/ops/echo-control/io" "$HOME/.config/systemd/user"
install -m 0644 "$here/dot.py" "$HOME/ops/echo-control/"
install -m 0755 "$here/echo-control.py" "$HOME/ops/echo-control/"
install -m 0644 "$here/echo-control.service" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable -q echo-control
systemctl --user restart echo-control
sleep 2
cat "$HOME/ops/echo-control/io/state.json"
