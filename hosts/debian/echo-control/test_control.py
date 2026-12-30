#!/usr/bin/env python3
"""echo-control against a stand-in Dot: hassmic-host, the PC version of the Dot's own software.

Runs on the mini PC, which has it (~/ops/jarvis-line/hassmic-host) and echo-dot-assist. The real Dot,
the line and the brain are not touched. `python3 -B test_control.py`
"""
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOST = Path.home() / "ops/jarvis-line/hassmic-host"
CAPTURE = Path.home() / "echo-dot-assist/testdata/alexa_espeak.raw"
PATTERNS = {"5": [], "4": ["active-end", "active-start", "anim_start_error_short", "active-thinking", "active-talking"],
            "3": ["ready-timer"], "2": ["call_outbound_ringing", "call_connected"], "1": [], "0": ["zzz_rainbow"]}


def design(name, colour="FF00AA"):
    return f"name {name}\nleds 12\nloop 0\n" + f"100:{','.join([colour] * 12)}\n100:{','.join(['000000'] * 12)}\n"


class ControlTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tmp = Path(tempfile.mkdtemp())
        lights = tmp / "etc/led-resources"
        lights.mkdir(parents=True)
        (tmp / "state").mkdir()
        dark = "loop\n1000:" + ",".join(["000"] * 12) + "\n"
        for names in PATTERNS.values():
            for name in names:
                (lights / f"{name}.animation").write_text("100:" + ",".join(["00F"] * 12) + "\n" + dark)
        (lights / "layer_config_common.json").write_text(json.dumps({"numberOfLayers": 6, "Layers": PATTERNS}))
        (tmp / "addrs").write_text("127.0.0.1\n")
        (tmp / "state/adopted").write_text("ha\n")
        (tmp / "play").touch()
        cls.env = {**os.environ, "HASSMIC_LED_ROOT": f"{tmp}/etc", "HASSMIC_FAKE_LED": f"{tmp}/led",
                   "HASSMIC_STATE": f"{tmp}/state", "HASSMIC_LEDS_RESULT": f"{tmp}/leds.result",
                   "HASSMIC_CAP": str(CAPTURE), "HASSMIC_PLAY": f"{tmp}/play", "HASSMIC_MDNS_FILE": f"{tmp}/mdns",
                   "HASSMIC_FAKE_ADDRS": f"{tmp}/addrs", "HASSMIC_ARB_ADDR": "127.255.255.255",
                   "HASSMIC_MODELS": f"{tmp}/models", "HASSMIC_LOG": f"{tmp}/log"}
        cls.broken = None
        cls.install_lights()
        cls.over = threading.Event()
        threading.Thread(target=cls.root, daemon=True).start()
        cls.host = subprocess.Popen(
            [HOST, "-P", "esphome", "-p", "16983", "-n", "Echo Test", "-W", "16984", "-a", "0", "-z", "0", "-o", "0"],
            env=cls.env, stderr=subprocess.DEVNULL)
        time.sleep(1.5)

        cls.asked = asked = []

        class Brain(BaseHTTPRequestHandler):
            def do_POST(self):
                asked.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass
        brain = HTTPServer(("127.0.0.1", 0), Brain)
        threading.Thread(target=brain.serve_forever, daemon=True).start()

        (tmp / "line.json").write_text('{"quiet_seconds": 30, "other": 1}')
        os.environ.update(ECHO_CONTROL_IO=f"{tmp}/io", ECHO_CONTROL_KEY=f"{tmp}/secret/key", LINE_SETTINGS=f"{tmp}/line.json", HOME_STATE=f"{tmp}/home.json",
                          ECHO_DOT_URL="http://127.0.0.1:16984", BRAIN_URL=f"http://127.0.0.1:{brain.server_port}")
        sys.path.insert(0, str(HERE))
        spec = importlib.util.spec_from_file_location("control", HERE / "echo-control.py")
        cls.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.module)
        cls.control = cls.module.Control()
        threading.Thread(target=cls.control.run, daemon=True).start()
        cls.first = cls.ask({"ring": [{"slots": ["think"], "design": None}]})   # before the button
        assert cls.ask({"pair": True})["ok"]
        time.sleep(1)
        cls.waiting = cls.state()["pairing"]
        cls.host.send_signal(signal.SIGUSR2)     # the button
        end = time.monotonic() + 8
        while not cls.state()["approved"] and time.monotonic() < end:
            time.sleep(0.2)

    @classmethod
    def tearDownClass(cls):
        cls.over.set()
        cls.host.kill()
        cls.host.wait()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def install_lights(cls):
        """What root does on the Dot when designs are applied (sysinstall.sh leds)."""
        out, etc = cls.tmp / "out", cls.tmp / "etc"
        shutil.rmtree(out, ignore_errors=True)
        out.mkdir()
        done = subprocess.run([HOST, "-G", out], env=cls.env, capture_output=True, text=True)
        if done.returncode or cls.broken:
            return "failed " + (cls.broken or done.stderr.strip())
        kept = etc / "layer_config_common.json.pre-hassmic"
        if not kept.exists():
            shutil.copy(etc / "led-resources/layer_config_common.json", kept)
        for old in (etc / "led-resources").glob("hassmic_*"):
            old.unlink()
        for new in out.iterdir():
            shutil.copy(new, etc / "hassmic-leds.digest" if new.name == "digest" else etc / "led-resources")
        return "ok"

    @classmethod
    def root(cls):
        request, result = cls.tmp / "state/leds-request", cls.tmp / "leds.result"
        while not cls.over.is_set():
            if request.exists():
                number = request.read_text().strip()
                request.unlink()
                part = result.with_suffix(".new")
                part.write_text(f"{number} {cls.install_lights()}\n")
                part.replace(result)
            time.sleep(0.1)

    @classmethod
    def state(cls):
        return json.loads((cls.tmp / "io/state.json").read_text())

    @classmethod
    def ask(cls, request, age=0):
        number = str(time.monotonic_ns())
        folder = cls.tmp / "io"
        folder.mkdir(exist_ok=True)
        part = folder / f"part-{number}"
        part.write_text(json.dumps(request))
        os.utime(part, (time.time() - age,) * 2)
        part.replace(folder / f"request-{number}.json")
        result, end = folder / f"result-{number}.json", time.monotonic() + (2 if age else 40)
        while time.monotonic() < end:
            if result.exists():
                return json.loads(result.read_text())
            time.sleep(0.1)

    def test_the_button_is_needed_once(self):
        self.assertFalse(self.first["ok"])
        self.assertIn("approved", self.first["message"])
        self.assertEqual(self.waiting, "waiting")
        self.assertTrue(self.state()["approved"])
        self.assertIsNone(self.state()["pairing"])
        self.assertEqual((self.tmp / "secret/key").stat().st_mode & 0o777, 0o600)

    def test_ring(self):
        done = self.ask({"ring": [{"slots": ["think", "talk"], "design": design("hub comet ff00aa 2")},
                                  {"slots": ["listen"], "design": design("hub breathe 0000ff 1", "0000FF")}]})
        self.assertEqual(done, {"ok": True, "message": "changed: light ring"})
        # This stand-in has no light for incoming calls: the rest of the list goes on, alone it is an error.
        self.assertTrue(self.ask({"ring": [{"slots": ["call_out", "call_in"], "design": None}]})["ok"])
        self.assertFalse(self.ask({"ring": [{"slots": ["call_in"], "design": None}]})["ok"])
        self.assertEqual({k: self.state()["ring"][k] for k in ("think", "talk", "listen")},
                         {"think": "hub comet ff00aa 2", "talk": "hub comet ff00aa 2", "listen": "hub breathe 0000ff 1"})
        self.assertTrue(list((self.tmp / "etc/led-resources").glob("hassmic_s_think*")), "on the ring, not only a draft")

        # Another one for thinking and speaking: the first is ours and unused, so it goes. Davide's stays.
        self.control.dot.call("POST", "/api/ring/design/0", design("Rainbow"))
        self.assertTrue(self.ask({"ring": [{"slots": ["think", "talk"], "design": design("hub solid 00ff00 2", "00FF00")}]})["ok"])
        names = {d["name"] for d in self.control.dot.json("GET", "/api/ring")["designs"]}
        self.assertEqual(names, {"hub solid 00ff00 2", "hub breathe 0000ff 1", "Rainbow"})

        self.assertTrue(self.ask({"ring": [{"slots": ["think", "talk", "listen"], "design": None}]})["ok"])
        self.assertEqual(self.state()["ring"]["think"], "")

        self.assertEqual(self.state()["designs"], {"Rainbow": design("Rainbow")})
        self.assertTrue(self.ask({"ring": [{"slots": ["think"], "design": {"name": "Rainbow"}}]})["ok"])
        self.assertEqual(self.state()["ring"]["think"], "Rainbow")
        self.assertFalse(self.ask({"ring": [{"slots": ["think"], "design": {"name": "Gone"}}]})["ok"])

    def test_ring_that_does_not_install(self):
        type(self).broken = "no space"
        try:
            done = self.ask({"ring": [{"slots": ["timer"], "design": design("hub solid ffffff 1")}]})
        finally:
            type(self).broken = None
        self.assertFalse(done["ok"])
        self.assertIn("no space", done["message"])

    def test_dot_settings(self):
        self.assertTrue(self.ask({"dot": {"volume": 35, "led_brightness": 60, "do_not_disturb": 1, "wake_sound": 0}})["ok"])
        now = self.state()["dot"]
        self.assertEqual([now[k] for k in ("volume", "led_brightness", "do_not_disturb", "wake_sound")], [35, 60, 1, 0])

    def test_call_settings(self):
        self.assertTrue(self.ask({"waits": {"quiet_seconds": 45}, "night": ["22:30", "07:15"]})["ok"])
        self.assertEqual(json.loads((self.tmp / "line.json").read_text()), {"quiet_seconds": 45, "other": 1})
        self.assertEqual(self.state()["waits"]["quiet_seconds"], 45)
        self.assertEqual(self.state()["waits"]["work_seconds"], 600)
        self.assertIn(("/settings", {"night": ["22:30", "07:15"]}), self.asked)

    def test_refused(self):
        for bad in ({}, [], {"shell": "ls"}, {"dot": {"online_updates": 1}}, {"dot": {"volume": 101}}, {"dot": {"volume": True}},
                    {"waits": {"quiet_seconds": 1}}, {"waits": {"quiet_seconds": "30"}}, {"night": ["25:00", "08:00"]},
                    {"ring": [{"slots": ["login"], "design": None}]}, {"ring": [{"slots": ["think"], "design": "name x\n"}]},
                    {"ring": [{"slots": ["think"], "design": design("Rainbow")}]}):
            with self.subTest(bad=bad):
                self.assertFalse(self.ask(bad)["ok"])

    def test_old_request_is_dropped(self):
        self.assertIsNone(self.ask({"waits": {"work_seconds": 77}}, age=120))
        self.assertNotIn("work_seconds", json.loads((self.tmp / "line.json").read_text()))


if __name__ == "__main__":
    unittest.main()
