#!/usr/bin/env python3
"""ci-gate.py <workflow> <repo clone> <commit> <path>...: may this commit be deployed?

The deploy loops pull main by themselves and used to ship before GitHub had finished testing.
Exit 0: yes. 75: not yet, ask again. 1: its checks failed.

Fails open after 20 minutes: a [skip ci] push has no run, and GitHub being down must not
hold deploys for ever.
"""
import json
import subprocess
import sys
import time
import urllib.request

REPO = "davide97g/homelab"
PATIENCE = 20 * 60


def git(clone, *args):
    return subprocess.run(["git", "-C", clone, *args], capture_output=True, text=True)


def decide(run, covers, age):
    """run: the workflow's latest on main, or None. covers: it tested this code. age: of the change, in s."""
    if run and covers and run["status"] == "completed":
        return 0 if run["conclusion"] in ("success", "skipped", "neutral") else 1
    return 75 if age < PATIENCE else 0


def main(workflow, clone, commit, *paths):
    change, when = git(clone, "log", "-1", "--format=%H %ct", commit, "--", *paths).stdout.split()
    run = None
    try:
        url = f"https://api.github.com/repos/{REPO}/actions/workflows/{workflow}.yml/runs?branch=main&event=push&per_page=1"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "deploy-loop"}), timeout=15) as resp:
            run = (json.load(resp)["workflow_runs"] or [None])[0]
    except (OSError, ValueError, KeyError) as err:
        print(f"{workflow}: GitHub did not say: {err}", file=sys.stderr)
    covers = bool(run) and git(clone, "merge-base", "--is-ancestor", change, run["head_sha"]).returncode == 0
    verdict = decide(run, covers, time.time() - int(when))
    print(f"{workflow}: {({0: 'go', 75: 'checks not finished', 1: 'checks FAILED, not deploying'})[verdict]}")
    return verdict


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
