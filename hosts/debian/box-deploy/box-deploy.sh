#!/usr/bin/env bash
# Push-to-deploy for what runs on the box outside Docker: JARVIS' services and
# the small metrics scripts. Same contract as Dokploy and nas-deploy: what is on
# main is what runs. Every 5 minutes it compares the installed files with main
# and, where they differ, tests the new ones, installs them, checks they answer,
# and puts the old ones back if not.
#
#   box-deploy.sh            install whatever differs from main
#   box-deploy.sh --status   say what matches, change nothing
#
# Writes ~/ops/metrics/box-deploy.prom (BoxDeployFailed, BoxScriptsDrift, BoxDeployLoopStale).
set -euo pipefail

STATE="$HOME/ops/box-deploy"
REPO="$STATE/repo"
METRICS="$HOME/ops/metrics"
ORIGIN="https://github.com/davide97g/homelab.git"
UNITS="$HOME/.config/systemd/user"
APPS=(jarvis-brain jarvis-line echo-control echo-metrics host-metrics)
# Backups and the deploy loops themselves are only compared: a person installs those.
WATCHED=(backup nas-backup restore-drill nas-sync nas-deploy box-deploy)

src_of() { case $1 in jarvis-*) echo "apps/tv/$1" ;; *) echo "hosts/debian/$1" ;; esac; }

# Where install.sh puts a file of the app; nothing for files that stay in the repo.
dest_of() {
  local app=$1 file=$2 dir="$HOME/ops/$1"
  [ "$app" = nas-sync ] && dir="$HOME/ops/xfer-nas"
  case $app/$file in
    */install.sh|*/README.md|*/test_*|nas-backup/nas-run.sh) ;;  # nas-run.sh lives on the NAS
    jarvis-line/CLAUDE.md) echo "$HOME/ops/jarvis-call/CLAUDE.md" ;;
    *.service|*.timer|*.path) echo "$UNITS/$file" ;;
    *) echo "$dir/$file" ;;
  esac
}

# The installed paths that differ from $SHA, one a line.
differs() {
  local app=$1 type blob path dest
  while read -r _ type blob path; do
    [ "$type" = blob ] || continue
    dest=$(dest_of "$app" "${path##*/}")
    [ -z "$dest" ] && continue
    [ -f "$dest" ] && [ "$(git hash-object "$dest")" = "$blob" ] || echo "$dest"
  done < <(git -C "$REPO" ls-tree "$SHA" "$(src_of "$app")/")
}

# Installing restarts the service: never in the middle of a call or of work.
busy() {
  local pid
  case $1 in
    jarvis-*) [ -e "$HOME/.local/state/jarvis-line/live" ] && return 0 ;;
  esac
  case $1 in
    jarvis-line) tmux capture-pane -pt jarvis-line 2>/dev/null | grep -q "esc to interrupt" ;;
    jarvis-brain)
      pid=$(systemctl --user show jarvis-brain -p MainPID --value)
      [ "$pid" != 0 ] && pgrep -P "$pid" >/dev/null ;;
    *) return 1 ;;
  esac
}

healthy() {
  case $1 in
    jarvis-brain) for _ in 1 2 3 4 5; do sleep 1; curl -fsS -m 5 -o /dev/null http://127.0.0.1:18790/healthz && return 0; done; return 1 ;;
    jarvis-line|echo-control) sleep 6; systemctl --user is-active -q "$1" ;;
    *) ! systemctl --user is-failed -q "$1.service" ;;
  esac
}

# Runs as a child (--run): bash ignores set -e inside an || list.
install_app() {
  local app=$1 out=$2
  if compgen -G "$out/test_*.py" >/dev/null && [ "$app" != echo-control ]; then  # that one drives a stand-in Dot
    (cd "$out" && python3 -B -m unittest discover -p 'test_*.py' 2>&1 | tail -4)
  fi
  bash "$out/install.sh" local >/dev/null
  healthy "$app"
}

deploy() {
  local app=$1 out old code=0 file dest
  out=$(mktemp -d "$STATE/export.XXXXXX"); old=$(mktemp -d "$STATE/old.XXXXXX")
  git -C "$REPO" archive "$SHA:$(src_of "$app")" | tar -x -C "$out"
  # What is replaced stays in replaced/<app>: somebody may have edited it by hand on the box.
  while read -r dest; do [ -f "$dest" ] && cp --parents "$dest" "$old/" || true; done < <(differs "$app")
  "$0" --run "$app" "$out" || code=$?
  if [ "$code" != 0 ]; then
    echo "$app FAILED ($code): putting the previous files back" >&2
    cp -a "$old$HOME/." "$HOME/" 2>/dev/null || true
    systemctl --user daemon-reload
    if [ -f "$UNITS/$app.timer" ]; then systemctl --user restart "$app.timer"; else systemctl --user restart "$app" || true; fi
    git -C "$REPO" rev-parse "$SHA:$(src_of "$app")" >"$STATE/apps/$app.failed"
  else
    rm -f "$STATE/apps/$app.failed"
    echo "$app: now at ${SHA:0:12}"
    # A file its install.sh does not know: say so once (BoxScriptsDrift), do not reinstall for ever.
    if [ -n "$(differs "$app")" ]; then
      echo "$app: install.sh left out $(differs "$app" | tr '\n' ' ')" >&2
      git -C "$REPO" rev-parse "$SHA:$(src_of "$app")" >"$STATE/apps/$app.failed"
    fi
  fi
  rm -rf "$STATE/replaced/$app" "$out"; mkdir -p "$STATE/replaced"; mv "$old" "$STATE/replaced/$app"
  echo "$code" >"$STATE/apps/$app.code"
  return "$code"
}

if [ "${1:-}" = --run ]; then install_app "$2" "$3"; exit; fi

mkdir -p "$STATE/apps" "$METRICS"
exec 9>"$STATE/lock"; flock -n 9 || { echo "already running"; exit 0; }
[ -d "$REPO/.git" ] || git clone --quiet --filter=blob:none "$ORIGIN" "$REPO"
git -C "$REPO" fetch --quiet origin main
SHA=$(git -C "$REPO" rev-parse origin/main)

if [ "${1:-}" = --status ]; then
  for app in "${APPS[@]}" "${WATCHED[@]}"; do
    found=$(differs "$app"); printf '%-14s %s\n' "$app" "${found:-matches main}"
  done
  exit 0
fi

failed=0
for app in "${APPS[@]}"; do
  [ -z "$(differs "$app")" ] && continue
  # Not tried again until its folder changes.
  if [ "$(cat "$STATE/apps/$app.failed" 2>/dev/null)" = "$(git -C "$REPO" rev-parse "$SHA:$(src_of "$app")")" ]; then
    [ "$(cat "$STATE/apps/$app.code")" = 0 ] || failed=1
    continue
  fi
  python3 "$HOME/ops/ci-gate/ci-gate.py" box "$REPO" "$SHA" "$(src_of "$app")" || continue
  if busy "$app"; then echo "$app: busy, next time"; continue; fi
  deploy "$app" 9>&- || failed=1
done

{
  echo "# TYPE homelab_box_deploy_last_check_timestamp_seconds gauge"
  echo "homelab_box_deploy_last_check_timestamp_seconds $(date +%s)"
  echo "# TYPE homelab_box_deploy_last_exit_code gauge"
  for app in "${APPS[@]}"; do echo "homelab_box_deploy_last_exit_code{app=\"$app\"} $(cat "$STATE/apps/$app.code" 2>/dev/null || echo 0)"; done
  echo "# TYPE homelab_box_deploy_drift gauge"
  for app in "${APPS[@]}" "${WATCHED[@]}"; do echo "homelab_box_deploy_drift{app=\"$app\"} $([ -z "$(differs "$app")" ] && echo 0 || echo 1)"; done
} >"$METRICS/box-deploy.prom.$$"
mv "$METRICS/box-deploy.prom.$$" "$METRICS/box-deploy.prom"
exit "$failed"
