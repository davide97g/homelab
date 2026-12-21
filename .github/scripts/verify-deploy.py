#!/usr/bin/env python3
"""After a Dokploy deploy reports done, ask the box whether it actually worked.

    verify-deploy.py <compose-file> [check-id,check-id,...]

A green Dokploy deploy means `compose up` returned. It does not mean the new
images are running, that their healthchecks passed, or that the service kept
the setting that matters -- Jellyfin 12.1 came up healthy with transcoding
silently moved to the CPU. The hub's /api/checks knows those things, so this
polls it until:

  * every image the compose file pins has a running container, not unhealthy
    and not still starting, and
  * every check named on the command line is settled (ok or warn),

then fails the run on anything that is not. Only this app's containers and
named checks count: an adguard deploy does not go red over a Radarr warning.

The hub sits behind Cloudflare Access on the monitoring hostname, so the call
carries an Access service token plus the hub's own CHECKS_TOKEN. With any of
them missing the step says so and passes: the deploy itself already succeeded.
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

ATTEMPTS = 30  # x 10 s: healthchecks with a 60 s start_period fit comfortably
INTERVAL = 10


def pinned_images(path: str) -> tuple[list[str], set[str]]:
    """Literal `image:` values; `${VAR:-x}` ones are locally built and carry no
    version to confirm. A digest is dropped because Docker reports a container's
    image by the reference without it.

    Also returns the images of one-shot services (`restart: "no"`), such as
    swarm-build: they do their job and exit, so exit code 0 counts as done."""
    images, oneshot = [], set()
    image = restart_no = None

    def close():
        if image and restart_no:
            oneshot.add(image)

    for line in open(path, encoding="utf-8"):
        if re.match(r"  [\w.-]+:\s*(#.*)?$", line):  # a new service block
            close()
            image = restart_no = None
        m = re.match(r"\s*image:\s*[\"']?([^\"'\s#]+)", line)
        if m and "${" not in m.group(1):
            image = m.group(1).split("@", 1)[0]
            images.append(image)
        if re.match(r"\s*restart:\s*[\"']?no[\"']?\s*(#.*)?$", line):
            restart_no = True
    close()
    return sorted(set(images)), oneshot


def done(c: dict) -> bool:
    return c["status"].startswith("Exited (0)")


def fetch(url: str, headers: dict[str, str]) -> dict:
    # Cloudflare's browser integrity check answers urllib's default
    # "Python-urllib/3.x" with 403 (error 1010) before Access even looks at
    # the service token, so name ourselves.
    req = urllib.request.Request(url, headers={"User-Agent": "homelab-deploy-verify/1", **headers})
    with urllib.request.urlopen(req, timeout=30) as res:
        body = res.read().decode()
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        # Cloudflare Access answers a missing or wrong service token with its
        # login page, 200 text/html.
        raise RuntimeError("not JSON -- is the Access service token allowed on the monitoring app?")


def judge(data: dict, images: list[str], oneshot: set[str], required: list[str]) -> tuple[str, list[str]]:
    """('ok' | 'wait' | 'fail', reasons)."""
    waiting, failing = [], []

    for image in images:
        ours = [c for c in data["containers"] if c["image"] == image]
        running = [c for c in ours if c["state"] == "running"]
        if not running and image in oneshot and any(done(c) for c in ours):
            continue
        if not running:
            state = ", ".join(f"{c['name']} {c['status']}" for c in ours) or "no container"
            waiting.append(f"{image}: not running ({state})")
        elif any("(unhealthy)" in c["status"] for c in running):
            failing.append(f"{image}: unhealthy")
        elif any("(health: starting)" in c["status"] for c in running):
            waiting.append(f"{image}: health starting")

    by_id = {c["id"]: c for c in data["checks"]}
    for cid in required:
        check = by_id.get(cid)
        if check is None:
            failing.append(f"check {cid}: not reported by the hub")
        elif check["level"] == "pending":
            waiting.append(f"{check['label']}: {check['detail']}")
        elif check["level"] == "fail":
            failing.append(f"{check['label']}: {check['detail']}")

    if waiting:
        return "wait", waiting + failing
    return ("fail" if failing else "ok"), failing


def summary(data: dict, images: list[str], oneshot: set[str], required: list[str], verdict: str) -> str:
    rows = ["| check | level | detail |", "|---|---|---|"]
    for c in data["checks"]:
        if c["id"] in required or c["id"] == "containers":
            rows.append(f"| {c['label']} | {c['level']} | {c['detail']} |")
    running = {c["image"] for c in data["containers"] if c["state"] == "running"}
    finished = {c["image"] for c in data["containers"] if c["image"] in oneshot and done(c)}
    img = "\n".join(
        f"- {'ok' if i in running else 'done (one-shot)' if i in finished else 'MISSING'} `{i}`" for i in images
    )
    return f"### Deploy verification: {verdict}\n\n{img}\n\n" + "\n".join(rows) + "\n"


def main() -> int:
    compose = sys.argv[1]
    required = [c for c in (sys.argv[2] if len(sys.argv) > 2 else "").split(",") if c]
    url = os.environ.get("HUB_CHECKS_URL", "")
    token = os.environ.get("HUB_CHECKS_TOKEN", "")
    cf_id = os.environ.get("CF_ACCESS_CLIENT_ID", "")
    cf_secret = os.environ.get("CF_ACCESS_CLIENT_SECRET", "")
    if not all([url, token, cf_id, cf_secret]):
        print("::notice::deploy verification skipped: HUB_CHECKS_URL, HUB_CHECKS_TOKEN or the Access service token is not set")
        return 0

    headers = {
        "authorization": f"Bearer {token}",
        "cf-access-client-id": cf_id,
        "cf-access-client-secret": cf_secret,
        "accept": "application/json",
    }
    images, oneshot = pinned_images(compose)
    print(f"expecting {len(images)} pinned images from {compose}; checks: {', '.join(required) or 'containers only'}")

    data, verdict, reasons = None, "wait", ["no answer from the hub yet"]
    refused = 0
    for attempt in range(1, ATTEMPTS + 1):
        try:
            data = fetch(url, headers)
            verdict, reasons = judge(data, images, oneshot, required)
            refused = 0
        except urllib.error.HTTPError as err:
            # 401 is the hub refusing HUB_CHECKS_TOKEN; 403 is Cloudflare Access
            # recognising the service token but finding no Service Auth policy
            # for it on the monitoring app (a wrong token gets a 302 instead).
            # Neither goes away by waiting, and neither says anything about the
            # deploy, which Dokploy has already reported done: say so loudly and
            # stop, rather than turn every deploy red for five minutes.
            if err.code in (401, 403):
                refused += 1
                if refused >= 3:
                    who = "the hub refused HUB_CHECKS_TOKEN" if err.code == 401 else (
                        "Cloudflare Access refused the service token: add a Service Auth policy "
                        "for it on the monitoring app"
                    )
                    print(f"::warning::deploy verification could not run: {who} (HTTP {err.code}). "
                          "Dokploy reported the deploy done; it was not checked further.")
                    return 0
            verdict, reasons = "wait", [f"hub: HTTP {err.code}"]
        except (urllib.error.URLError, RuntimeError, KeyError, TimeoutError) as err:
            # The hub restarts when the hub itself is what was deployed.
            verdict, reasons = "wait", [f"hub: {err}"]
        if verdict != "wait":
            break
        print(f"[{attempt}/{ATTEMPTS}] waiting: " + "; ".join(reasons))
        time.sleep(INTERVAL)

    if data is not None and os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(summary(data, images, oneshot, required, verdict))

    if verdict == "ok":
        print("deploy verified")
        return 0
    for r in reasons:
        print(f"::error::{r}")
    if verdict == "wait":
        print(f"::error::still not settled after {ATTEMPTS * INTERVAL} s")
    return 1


if __name__ == "__main__":
    sys.exit(main())
