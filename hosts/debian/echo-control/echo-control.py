#!/usr/bin/env python3
"""Carries out what the hub's Echo page asks: the ring's designs, the Dot's settings, the line's waits.

The hub runs in a container and shares one folder with this service (~/ops/echo-control/io). It leaves
`request-<id>.json`; this answers with `result-<id>.json` and keeps `state.json` fresh. The Dot's key stays
outside that folder. Everything a request may touch is listed here, with its limits.
"""
import json
import os
import re
import sys
import threading
import time
import urllib.request
from pathlib import Path

from dot import Dot, NotApproved

IO = Path(os.environ.get("ECHO_CONTROL_IO", Path.home() / "ops/echo-control/io"))
KEY = Path(os.environ.get("ECHO_CONTROL_KEY", Path.home() / ".local/state/echo-control/key"))
URL = os.environ.get("ECHO_DOT_URL", "http://192.168.15.167:28931")
LINE = Path(os.environ.get("LINE_SETTINGS", Path.home() / ".local/state/jarvis-line/settings.json"))
HOME = Path(os.environ.get("HOME_STATE", Path.home() / ".local/state/jarvis-brain/home.json"))
BRAIN = os.environ.get("BRAIN_URL", "http://127.0.0.1:18790")

SLOTS = ("listen", "end", "think", "talk", "timer", "call_out", "call_in", "call_live", "call_end")
DOT = {"volume": (0, 100), "led_brightness": (1, 100), "do_not_disturb": (0, 1), "wake_sound": (0, 2),
       "timer_ring": (10, 600)}
WAITS = {"quiet_seconds": (5, 600), "question_seconds": (5, 1200), "work_seconds": (30, 3600),
         "history_calls": (1, 20), "history_minutes": (5, 1440)}
DEFAULTS = {"quiet_seconds": 30, "question_seconds": 120, "work_seconds": 600, "history_calls": 5,
            "history_minutes": 60}     # jarvis-line/line.py SETTINGS
OURS = "hub "           # designs this service made; the others are Davide's and are never deleted
DESIGN_MAX = 60_000
REFRESH = 30


def write(path, value):
    part = path.with_name(f".{path.name}.part")
    part.write_text(json.dumps(value, ensure_ascii=False))
    part.replace(path)


def read(path):
    try:
        found = json.loads(path.read_text())
        return found if isinstance(found, dict) else {}
    except (OSError, ValueError):
        return {}


def whole(value, low, high, name):
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}")
    return value


def design_name(text):
    if not isinstance(text, str) or len(text) > DESIGN_MAX:
        raise ValueError("not a design")
    found = re.match(r"name (hub [a-z0-9 ]{1,40})\nleds 12\nloop \d+\n(\d+:[0-9A-Fa-f]{6}(,[0-9A-Fa-f]{6}){11}\n)+\Z", text)
    if not found:
        raise ValueError("not a design")
    return found[1]


class Control:
    def __init__(self):
        self.dot = None
        self.lock = threading.Lock()   # one conversation with the Dot at a time
        self.pairing = None            # None, "waiting", or why it did not work
        self.state = {}
        self.designs = (None, {})      # which designs, and Davide's own as text

    def reach(self):
        if not self.dot:
            self.dot = Dot(URL, KEY)
        return self.dot

    # --- the Dot

    def look(self):
        """What the page shows. An unreachable or unapproved Dot is a normal answer."""
        state = {"at": time.time(), "reachable": False, "approved": False, "pairing": self.pairing,
                 "ring": {}, "dot": {}, "designs": {},
                 "waits": {k: v for k, v in {**DEFAULTS, **read(LINE)}.items() if k in WAITS},
                 "night": read(HOME).get("settings", {}).get("night", ["23:00", "08:00"])}
        try:
            with self.lock:
                dot = self.reach()
                state["reachable"] = True
                ring = dot.json("GET", "/api/ring")
                settings = dot.json("GET", "/api/state")["settings"]
                if self.designs[0] != ring["designs"]:
                    self.designs = (ring["designs"], self.library(dot))
            state["approved"] = True
            names = {d["id"]: d["name"] for d in ring["designs"]}
            state["ring"] = {s["id"]: names.get(s["design"], "") for s in ring["slots"]
                             if s["id"] in SLOTS and s["available"]}
            state["designs"] = self.designs[1]
            state["dot"] = {s["name"]: s["value"] for s in settings if s["name"] in DOT}
        except NotApproved:
            pass
        except (OSError, ValueError, KeyError) as err:
            self.dot = None            # a reset Dot has another key
            print("the Dot does not answer:", repr(err), flush=True)
        self.state = state
        write(IO / "state.json", state)

    @staticmethod
    def library(dot):
        """Davide's own designs, for the page to show and choose."""
        found = {}
        for block in re.split(r"^design \d+\n", dot.call("GET", "/api/ring/designs"), flags=re.M):
            name = re.match(r"name (.+)", block)
            if name and not name[1].startswith(OURS) and len(block) <= DESIGN_MAX:
                found[name[1]] = block.rstrip() + "\n"
        return found

    def ring(self, changes):
        """[{"slots": [...], "design": text, {"name": one of Davide's} or null}]: null is Amazon's own."""
        if not isinstance(changes, list) or not changes:
            raise ValueError("no ring changes")
        wanted = []
        for change in changes:
            slots, text = change.get("slots"), change.get("design")
            if not isinstance(slots, list) or not slots or not set(slots) <= set(SLOTS):
                raise ValueError("unknown moment")
            name = text.get("name") if isinstance(text, dict) else None if text is None else design_name(text)
            wanted.append((slots, text, name))
        dot = self.reach()
        now = dot.json("GET", "/api/ring")
        if not now["installed"]:
            raise ValueError("this Dot does not take ring designs")
        there = {s["id"] for s in now["slots"] if s["available"]}
        have = {d["name"]: d["id"] for d in now["designs"]}
        lines = []
        for slots, text, name in wanted:
            slots = [slot for slot in slots if slot in there]   # one the Dot lacks refuses the whole list
            if not slots:
                raise ValueError("this Dot has no light for that moment")
            number = 0
            if isinstance(text, dict):
                if name not in have:
                    raise ValueError("that design is not on the Dot any more")
                number = have[name]
            elif name:
                # The name says style, colours and speed, but saved again: how a style looks may have changed.
                number = dot.json("POST", f"/api/ring/design/{have.get(name, 0)}", text)["id"]
                have[name] = number
            lines += [f"{slot} {number}" for slot in slots]
        dot.call("POST", "/api/ring/assign", "\n".join(lines) + "\n")
        dot.call("POST", "/api/ring/apply")
        end = time.monotonic() + 60
        while (now := dot.json("GET", "/api/ring"))["state"] == "installing":
            if time.monotonic() > end:
                raise ValueError("the Dot is still installing the lights after a minute")
            time.sleep(0.5)
        if now["state"] == "failed":
            raise ValueError(now["error"] or "the Dot could not install the lights")
        used = {n for s in now["slots"] for n in (s["design"], s["applied"])}
        for d in now["designs"]:
            if d["name"].startswith(OURS) and d["id"] not in used:
                dot.call("POST", f"/api/ring/delete/{d['id']}")

    def settings(self, values):
        lines = [f"{name}={whole(value, *DOT[name], name)}" for name, value in values.items()]
        answer = self.reach().json("POST", "/api/set", "\n".join(lines) + "\n")
        if answer["errors"]:
            raise ValueError(answer["errors"].strip())

    def pair(self):
        if self.pairing == "waiting":
            return
        self.pairing = "waiting"
        threading.Thread(target=self._pair, daemon=True).start()

    def _pair(self):
        end, answer = time.monotonic() + 70, {}
        try:
            while time.monotonic() < end:
                with self.lock:
                    answer = self.reach().ask("hub (mini PC)")
                if answer["login"] == "approved":
                    self.pairing = None
                    return self.look()
                if answer["login"] == "refused" and answer.get("why") not in ("busy", "contested"):
                    break
                time.sleep(1)
            self.pairing = "the button was not pressed in time"
        except (OSError, ValueError, KeyError) as err:
            self.dot, self.pairing = None, f"the Dot does not answer: {err}"
        self.look()

    # --- the call

    @staticmethod
    def waits(values):
        for name, value in values.items():
            whole(value, *WAITS[name], name)
        write(LINE, {**read(LINE), **values})

    @staticmethod
    def night(hours):
        if (not isinstance(hours, list) or len(hours) != 2
                or not all(isinstance(h, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", h) for h in hours)):
            raise ValueError("quiet hours must be two times, like 23:00")
        ask = urllib.request.Request(f"{BRAIN}/settings", json.dumps({"night": hours}).encode(),
                                     {"Content-Type": "application/json"})
        urllib.request.urlopen(ask, timeout=5).close()

    # --- requests

    def handle(self, request):
        known = {"pair", "ring", "dot", "waits", "night"}
        if not isinstance(request, dict) or not request or not set(request) <= known:
            raise ValueError("unknown request")
        for part, limits in (("dot", DOT), ("waits", WAITS)):
            if part in request and (not isinstance(request[part], dict) or not set(request[part]) <= set(limits)):
                raise ValueError("unknown setting")
        if request.get("pair"):
            self.pair()
            return "waiting for the Dot's button"
        done = []
        if request.get("waits"):
            self.waits(request["waits"])
            done.append("call settings")
        if request.get("night"):
            self.night(request["night"])
            done.append("quiet hours")
        with self.lock:
            if request.get("dot"):
                self.settings(request["dot"])
                done.append("Dot settings")
            if request.get("ring"):
                self.ring(request["ring"])
                done.append("light ring")
        return "changed: " + ", ".join(done) if done else "nothing to change"

    def answer(self, path):
        number = path.stem.removeprefix("request-")
        fresh = time.time() - path.stat().st_mtime < 60
        try:
            request = json.loads(path.read_text())
        except ValueError:
            request = None
        path.unlink()
        if not fresh:
            return                      # asked while this was off: nobody waits for it any more
        try:
            result = {"ok": True, "message": self.handle(request)}
        except NotApproved as err:
            result = {"ok": False, "message": str(err)}
        except (OSError, ValueError, KeyError, AttributeError) as err:
            if isinstance(err, OSError):
                self.dot = None
            result = {"ok": False, "message": str(err) or repr(err)}
        print(number, result, flush=True)
        self.look()
        write(IO / f"result-{number}.json", result)

    def run(self):
        IO.mkdir(parents=True, exist_ok=True)
        looked = -REFRESH
        while True:
            for path in sorted(IO.glob("request-*.json"), key=lambda p: p.stat().st_mtime):
                self.answer(path)
                looked = time.monotonic()
            if time.monotonic() - looked >= REFRESH:
                looked = time.monotonic()
                self.look()
                for old in IO.glob("result-*.json"):
                    if time.time() - old.stat().st_mtime > 600:
                        old.unlink()
            time.sleep(0.3)


if __name__ == "__main__":
    sys.exit(Control().run())
