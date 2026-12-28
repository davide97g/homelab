#!/usr/bin/env bash
# Copy the HDMI launcher to the mini PC. Does not start or enable it.
# Usage: apps/tv/hdmi/install.sh   (DEPLOY_HOST defaults to the `homelab` ssh alias)
set -euo pipefail
cd "$(dirname "$0")"
HOST="${DEPLOY_HOST:-homelab}"
ssh "$HOST" 'mkdir -p ~/homelab-tv ~/.config/systemd/user && cat > ~/homelab-tv/homelab-tv.sh && chmod +x ~/homelab-tv/homelab-tv.sh' < homelab-tv.sh
ssh "$HOST" 'cat > ~/.config/systemd/user/homelab-tv.service && systemctl --user daemon-reload' < homelab-tv.service
echo "installed: ssh $HOST systemctl --user start homelab-tv"
