#!/usr/bin/env python3
"""The Echo Dot's state for Prometheus, in ~/ops/metrics/echo.prom (textfile collector).

Only states, times and counts leave this script: never a call's title or words.
It reads and asks; it changes nothing and needs no restart of what it watches.
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HOME = Path.home()
STATE = HOME / ".local/state"
OUT = HOME / "ops/metrics/echo.prom"
DOT = os.environ.get("ECHO_DOT_URL", "http://192.168.15.167:28931/")

sys.path.insert(0, str(HOME / "ops/jarvis-line"))
sys.dont_write_bytecode = True


def answers(url):
    try:
        with urllib.request.urlopen(url, timeout=4) as r:
            return r.status == 200
    except OSError:
        return False


def listens(port):
    try:
        socket.create_connection(("127.0.0.1", port), 3).close()
        return True
    except OSError:
        return False


def read(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def out(*args):
    return subprocess.run(args, capture_output=True, text=True).stdout


def collect():
    parts = {
        "dot": answers(DOT),
        "homeassistant": answers("http://127.0.0.1:8123/"),
        "line": answers("http://127.0.0.1:18792/ready"),
        "brain": answers("http://127.0.0.1:18790/healthz"),
        "stt": listens(10300),
        "tts": listens(10200),
    }
    lines = [f'homelab_echo_part_up{{part="{name}"}} {int(up)}' for name, up in parts.items()]

    # The Dot's microphone is piped into Claude only while a call is open.
    in_call = bool(out("pgrep", "-u", str(os.getuid()), "-f", "node.name=jarvis_feed_").strip())
    lines.append(f"homelab_echo_in_call {int(in_call)}")

    today = out("journalctl", "--user", "-u", "jarvis-line", "--since", "today", "-o", "cat", "--no-pager")
    answered = sum(line.startswith("answered after") for line in today.splitlines())
    lines.append(f"homelab_echo_calls_today {answered}")

    calls = sorted((STATE / "jarvis-line/calls").glob("*.json"))
    last = read(calls[-1]) if calls else {}
    if last.get("ended"):
        lines.append(f"homelab_echo_last_call_ended_timestamp_seconds {last['ended']:.0f}")
        lines.append(f"homelab_echo_last_call_duration_seconds {last['ended'] - last['began']:.0f}")

    home = read(STATE / "jarvis-brain/home.json")
    lines.append(f"homelab_echo_reminders {len(home.get('reminders') or {})}")

    try:
        from line import settings
        values = dict(settings())
    except Exception as err:  # the page shows no settings rather than stale ones
        print("settings not readable:", err, file=sys.stderr)
        values = {}
    night = (home.get("settings") or {}).get("night") or []
    for name, clock in zip(("night_from_minutes", "night_to_minutes"), night):
        hours, minutes = clock.split(":")
        values[name] = int(hours) * 60 + int(minutes)
    lines += [f'homelab_echo_setting{{name="{k}"}} {v}' for k, v in values.items()]

    lines.append(f"homelab_echo_checked_timestamp_seconds {time.time():.0f}")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    text = collect()
    part = OUT.with_name(f"echo.prom.{os.getpid()}")
    part.write_text(text)
    part.chmod(0o644)
    part.replace(OUT)
