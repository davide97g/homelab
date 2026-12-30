#!/usr/bin/env bash
# Takes the rules and the Alertmanager config out of docker-compose.yml and checks them with the
# same images that run them. Needs Docker and Python; run ./build.py first.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
export NAS_TAILNET_IP=100.64.0.1 QBITTORRENT_USER=ci QBITTORRENT_PASS=ci GRAFANA_ADMIN_PASSWORD=ci \
  ALERT_TELEGRAM_BOT_TOKEN=0:ci ALERT_TELEGRAM_CHAT_ID=-1 HEALTHCHECKS_PING_URL=https://hc-ping.com/ci
docker compose -f docker-compose.yml config --format json >"$work/compose.json"
python3 - "$work" <<'PY'
import json, pathlib, sys
work = pathlib.Path(sys.argv[1])
configs = json.loads((work / "compose.json").read_text())["configs"]
for name, file in (("prometheus_rules_yml", "rules.yml"), ("alertmanager_yml", "alertmanager.yml")):
    (work / file).write_text(configs[name]["content"].replace("$$", "$"))
PY
cp alerts_test.yml "$work/"; chmod -R a+rX "$work"
image() { grep -m1 -o "$1:.*" docker-compose.yml; }
docker run --rm -v "$work:/t:ro" -w /t --entrypoint promtool "$(image prom/prometheus)" check rules rules.yml
docker run --rm -v "$work:/t:ro" -w /t --entrypoint promtool "$(image prom/prometheus)" test rules alerts_test.yml
docker run --rm -v "$work:/t:ro" --entrypoint amtool "$(image prom/alertmanager)" check-config /t/alertmanager.yml
