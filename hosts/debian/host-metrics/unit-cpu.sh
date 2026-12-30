#!/usr/bin/env bash
# CPU seconds used by everything on the box that is not a container, one series per systemd
# unit or scope. cAdvisor only sees containers, so a browser left behind by a test session
# burned most of a core for 16 hours on 2026-12-30 and nothing said so.
# Written to ~/ops/metrics/units.prom for node-exporter's textfile collector. No sudo.
set -euo pipefail
root=${CGROUP_ROOT:-/sys/fs/cgroup}
dir=${METRICS_DIR:-$HOME/ops/metrics}; mkdir -p "$dir"
tmp="$dir/units.prom.$$"; trap 'rm -f "$tmp"' EXIT

# Only .service and .scope: slices are sums of these. Units under a minute of CPU are left
# out, to keep the short-lived ones from piling up as series. A unit may vanish mid-read.
{
  echo '# HELP homelab_unit_cpu_seconds_total CPU time of a systemd unit or scope, containers excluded.'
  echo '# TYPE homelab_unit_cpu_seconds_total counter'
  find "$root" \( -name 'docker-*.scope' -o -name docker \) -prune -o \
       -name cpu.stat -print 2>/dev/null |
    while IFS= read -r file; do
      unit=$(basename "$(dirname "$file")")
      case $unit in user@*|*.slice) continue ;; *.service|*.scope) ;; *) continue ;; esac
      usec=$(awk '/^usage_usec/ { print $2 }' "$file" 2>/dev/null) || continue
      unit=${unit//\\x2d/-}; unit=${unit//\\/_}
      printf '%s\t%s\n' "$unit" "${usec:-0}"
    done |
    awk -F'\t' '{ cpu[$1] += $2 }
      END { for (u in cpu) if (cpu[u] >= 60e6)
        printf "homelab_unit_cpu_seconds_total{unit=\"%s\"} %.1f\n", u, cpu[u] / 1e6 }'
} >"$tmp"
chmod 0644 "$tmp"; mv "$tmp" "$dir/units.prom"
