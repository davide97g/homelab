#!/usr/bin/env python3
"""JARVIS' line: the Echo Dot's Drop In, picked up by a real Claude Code voice call.

Echo software built for the PC (hassmic-host, see build.sh) runs here as a second Echo
called "jarvis". When the Dot drops in on it, it rings; this starts `/voice call` in a
Claude Code session kept in tmux, joins the two sounds through PipeWire, and answers.

  Dot  <-- Drop In, Opus, encrypted -->  hassmic-host  <-- pipes -->  PipeWire  <-->  Claude

The call ends when Davide says so, from the Dot's button, or after 10 quiet minutes.
"""

import fcntl
import json
import os
import re
import signal
import struct
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOME = Path.home()
HERE = Path(__file__).resolve().parent
STATE = Path(os.environ.get("LINE_STATE", HOME / ".local/state/jarvis-line"))
WORK = Path(os.environ.get("LINE_WORK", HOME / "ops/jarvis-call"))
CLAUDE = os.environ.get("CLAUDE_BIN", str(HOME / ".local/bin/claude"))
MODEL = os.environ.get("LINE_MODEL", "claude-opus-5-6")
MCP_URL = os.environ.get("LINE_MCP_URL", "http://127.0.0.1:8787/mcp")
TMUX = "jarvis-line"
QUIET_SECONDS = 10 * 60
RATE = 16000
KEY_ACTION = 138
READY_PORT = int(os.environ.get("LINE_READY_PORT", "18792"))
HANG_UP = re.compile(
    r"\b(spegniti|spengiti|spediti|spegnti|ciao ciao|chiudiamo|chiudi pure|riaggancia|riattacca|chiudi (la )?(chiamata|telefonata)|termina (la )?chiamata|"
    r"basta così|puoi (chiudere|spegnerti|riagganciare)|ci sentiamo dopo|a dopo|"
    r"hang up|end (the )?call|goodbye|bye bye)\b", re.I)


def log(*words):
    print(*words, flush=True)


def run(*command):
    return subprocess.run(command, capture_output=True, text=True, timeout=10)


def fifo(path):
    """A pipe held open at both ends, so neither side ever sees it close."""
    path.unlink(missing_ok=True)
    os.mkfifo(path, 0o600)
    return os.open(path, os.O_RDWR | os.O_NONBLOCK)


def pw_nodes():
    found = {}
    for item in json.loads(run("pw-dump").stdout or "[]"):
        if item["type"].endswith("Node"):
            props = item["info"]["props"]
            found.setdefault(props.get("node.name"), []).append((item["id"], props))
    return found


class Session:
    """Claude Code in tmux, waiting between calls: it remembers earlier ones."""

    def __init__(self):
        self.offset = 0

    def screen(self):
        return run("tmux", "capture-pane", "-pt", TMUX).stdout

    def keys(self, *keys):
        run("tmux", "send-keys", "-t", TMUX, *keys)

    def ready(self):
        return "❯" in self.screen()[-900:]

    def on_call(self):
        return "✔ Call ·" in self.screen()

    def ensure(self):
        if run("tmux", "has-session", "-t", TMUX).returncode == 0:
            return
        mcp = json.dumps({"mcpServers": {"casa": {"type": "http", "url": MCP_URL}}})
        run("tmux", "new-session", "-d", "-s", TMUX, "-x", "160", "-y", "50", "-c", str(WORK),
            CLAUDE, "--model", MODEL, "--permission-mode", "auto", "--name", "JARVIS",
            "--mcp-config", mcp, "--allowedTools", "mcp__casa", "--disallowedTools", "AskUserQuestion")
        log("claude started")

    def start_call(self):
        self.ensure()
        deadline = time.monotonic() + 15
        while not self.ready() and time.monotonic() < deadline:
            time.sleep(0.2)
        self.keys("C-u")
        self.keys("-l", "/voice call")
        time.sleep(0.25)
        self.keys("Enter")

    def unreachable(self):
        """The last call failed on the way to Anthropic, it was not ended."""
        return "Couldn't reach the voice service" in self.screen().rpartition("/voice call")[2]

    def hang_up(self):
        if self.on_call():
            self.keys("C-x", "h")

    def transcript(self):
        folder = HOME / ".claude/projects" / re.sub(r"[^A-Za-z0-9]", "-", str(WORK))
        return max(folder.glob("*.jsonl"), key=lambda p: p.stat().st_mtime, default=None)

    def said(self, reset=False):
        """What was said on the call since last asked: (who, words)."""
        path = self.transcript()
        if not path:
            return []
        size = path.stat().st_size
        if reset or size < self.offset:
            self.offset = size
            return []
        with path.open("rb") as f:
            f.seek(self.offset)
            data = f.read()
        data = data[:data.rfind(b"\n") + 1]
        self.offset += len(data)
        lines = []
        for raw in data.splitlines():
            try:
                row = json.loads(raw)
            except ValueError:
                continue
            if row.get("type") == "queue-operation" and row.get("operation") == "enqueue":
                match = re.match(r"(User|Claude) \(voice\): (.*)", str(row.get("content") or ""), re.S)
                if match:
                    lines.append(match.groups())
        return lines


class Line:
    def __init__(self):
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        WORK.mkdir(parents=True, exist_ok=True)
        self.children = []
        self.pumps = []
        self.feed = "jarvis_feed"
        self.session = Session()
        self.calling = threading.Lock()
        self.over = threading.Event()
        self.live = False
        self.host = None
        self.keypad = fifo(STATE / "keypad")
        self.from_dot = fifo(STATE / "from-dot")
        self.to_dot = fifo(STATE / "to-dot")

    # --- what runs all the time

    def nodes(self):
        for name, kind in (("jarvis_mic", "Audio/Source/Virtual"), ("jarvis_spk", "Audio/Sink")):
            if name not in pw_nodes():
                self.children.append(subprocess.Popen(
                    ["pw-cli", "-m", "create-node", "adapter",
                     f"{{ factory.name=support.null-audio-sink node.name={name} node.description={name} "
                     f"media.class={kind} audio.position=[MONO] audio.rate=48000 object.linger=false "
                     "priority.session=1 }"],
                    stdin=subprocess.PIPE, stdout=subprocess.DEVNULL))

    def echo(self):
        config = STATE / "config"
        lines = config.read_text().splitlines() if config.exists() else []
        lines = [l for l in lines if not l.startswith(("drop_in_answer=", "arbitration="))]
        config.write_text("\n".join([*lines, "drop_in_answer=ask", "arbitration=off"]) + "\n")
        env = {**os.environ, "HASSMIC_STATE": str(STATE), "HASSMIC_VOIP": str(STATE / "from-dot"),
               "HASSMIC_CALL_CAP": str(STATE / "to-dot"), "HASSMIC_PLAY": "/dev/null",
               "HASSMIC_MODELS": str(STATE / "models"), "HASSMIC_EARCONS": str(STATE / "none") + "/",
               "HASSMIC_MDNS_FILE": str(STATE / "none")}
        self.host = subprocess.Popen(
            [str(HERE / "hassmic-host"), "-P", "esphome", "-p", os.environ.get("LINE_PORT", "26053"),
             "-n", "jarvis", "-L", "-V", "-z", "0", "-o", "0", "-W", "0", "-B",
             "-a", os.environ.get("LINE_ARB", "28930"), "-i", os.environ.get("LINE_AUDIO", "28932"),
             "-b", str(STATE / "keypad")],
            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, errors="replace")
        self.children.append(self.host)

    def press(self):
        """The action button of our Echo: answers, or ends the call."""
        for value in (1, 0):
            os.write(self.keypad, struct.pack("llHHi", 0, 0, 1, KEY_ACTION, value))
            time.sleep(0.06)

    def ready(self):
        """Home Assistant asks before it calls: paired with the Dot, and able to answer."""
        up = self.host is not None and self.host.poll() is None
        return up and (STATE / "paired").exists() and not (STATE / "off").exists()

    def serve_ready(self):
        line = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/ready" and line.ready() else 503)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        threading.Thread(target=HTTPServer(("127.0.0.1", READY_PORT), Handler).serve_forever, daemon=True).start()

    # --- one call

    def _pump_in(self):
        """The Dot's microphone, from hassmic-host's pipe into Claude's microphone."""
        self.feed = f"jarvis_feed_{time.monotonic_ns()}"  # never an earlier call's
        play = subprocess.Popen(
            ["pw-cat", "-p", "--raw", "--rate", str(RATE), "--channels", "1", "--format", "s16",
             "--latency", "40ms", "-P", f"{{ node.name={self.feed} node.autoconnect=false }}", "-"],
            stdin=subprocess.PIPE)
        self.pumps.append(play)
        fcntl.fcntl(play.stdin, fcntl.F_SETPIPE_SZ, 4096)

        def go():
            try:
                while play.poll() is None and not self.over.is_set():
                    try:
                        play.stdin.write(os.read(self.from_dot, 4096))
                        play.stdin.flush()
                    except BlockingIOError:
                        time.sleep(0.005)
            except (BrokenPipeError, ValueError):
                pass
        threading.Thread(target=go, daemon=True).start()

    def _pump_out(self):
        """Claude's voice, to the pipe hassmic-host reads as its microphone."""
        record = subprocess.Popen(
            ["pw-cat", "-r", "--raw", "--rate", str(RATE), "--channels", "1", "--format", "s16",
             "--latency", "20ms", "--target", "jarvis_spk", "-P", "{ stream.capture.sink=true }", "-"],
            stdout=subprocess.PIPE)
        self.pumps.append(record)

        def go():
            while data := os.read(record.stdout.fileno(), 3200):
                try:
                    os.write(self.to_dot, data)
                except BlockingIOError:
                    self._drain(self.to_dot)  # nobody reads yet: only what is said now matters
        threading.Thread(target=go, daemon=True).start()

    @staticmethod
    def _drain(fd):
        try:
            while os.read(fd, 65536):
                pass
        except BlockingIOError:
            pass

    def _join(self, deadline):
        """Points the call's two streams at our devices, wherever PipeWire put them."""
        while time.monotonic() < deadline and not self.over.is_set():
            nodes = pw_nodes()
            ours = {}
            for name, found in nodes.items():
                for number, props in found:
                    if props.get("application.name", "").startswith("PipeWire ALSA [2.") or re.match(
                            r"alsa_(playback|capture)\.\d+\.\d+\.\d+$", str(name)):
                        ours[props.get("media.class")] = number
            if {"Stream/Output/Audio", "Stream/Input/Audio"} <= ours.keys() and self.feed in nodes:
                run("pw-metadata", str(ours["Stream/Output/Audio"]), "target.object", "jarvis_spk", "Spa:Id")
                run("pw-metadata", str(ours["Stream/Input/Audio"]), "target.object", "jarvis_mic", "Spa:Id")
                linked = run("pw-link", f"{self.feed}:output_MONO", "jarvis_mic:input_MONO")
                if linked.returncode == 0 or "exists" in linked.stderr:
                    return True
            time.sleep(0.15)
        return False

    def call(self):
        if not self.calling.acquire(blocking=False):
            return
        began = time.monotonic()
        try:
            self.over.clear()
            self._drain(self.from_dot)
            self._drain(self.to_dot)
            self.nodes()  # back, if something stopped them
            self.session.ensure()
            self.session.said(reset=True)
            self._pump_in()
            self._pump_out()
            self.session.start_call()
            if not self._join(began + 20):
                log("the Claude call did not start:", self.session.screen()[-600:])
                if not self.over.is_set():
                    self.press_end()
                return
            self.press()
            log(f"answered after {time.monotonic() - began:.1f} s")
            self._watch()
        finally:
            self.session.hang_up()
            for pump in self.pumps:
                pump.kill()  # pw-cat waits on its pipe and does not mind SIGTERM
                pump.wait()
            self.pumps.clear()
            self.calling.release()
            log("call over")

    def press_end(self):
        """Refuses a ringing call by answering and ending it: the button does nothing else."""
        self.press()
        time.sleep(0.5)
        self.press()

    def _watch(self):
        heard = time.monotonic()
        leaving = None
        redials = 0
        while not self.over.wait(0.4):
            for who, words in self.session.said():
                if who == "User":
                    heard = time.monotonic()
                    if HANG_UP.search(words):
                        leaving = time.monotonic() + 6
                elif leaving:
                    leaving = time.monotonic() + 1.5  # its goodbye is on the way out
            now = time.monotonic()
            if leaving and now > leaving and "· speaking" not in self.session.screen():
                log("hung up on request")
                break
            if now - heard > QUIET_SECONDS:
                log("nobody spoke for 10 minutes")
                break
            if now - heard > 5 and not self.session.on_call():
                if redials < 2 and self.session.unreachable():
                    redials += 1
                    log("the voice service did not answer, calling again")
                    self.session.start_call()
                    if self._join(time.monotonic() + 20):
                        heard = time.monotonic()
                        continue
                log("Claude ended the call")
                break
        if not self.over.is_set() and self.live:
            self.press()

    def main(self):
        self.nodes()
        time.sleep(0.5)
        self.session.ensure()
        self.echo()
        self.serve_ready()
        for line in self.host.stderr:
            line = line.rstrip()
            if re.search(r"drop in|arbitration|call:", line):
                log("echo:", line)
            if "ringing until the action button" in line:
                threading.Thread(target=self.call, daemon=True).start()
            elif re.search(r"arbitration: (joined|moved to the older|pairing: handing) ", line):
                (STATE / "paired").touch()
            elif "drop in: connected with" in line:
                self.live = True
            elif "drop in: ended with" in line or "drop in: call from" in line:
                self.live = False
                self.over.set()
        raise SystemExit("the Echo software stopped")

    def stop(self, *_):
        self.over.set()
        self.session.hang_up()
        for child in [*self.pumps, *self.children]:
            child.terminate()
        os._exit(0)


if __name__ == "__main__":
    line = Line()
    signal.signal(signal.SIGTERM, line.stop)
    signal.signal(signal.SIGINT, line.stop)
    # `systemctl --user kill --kill-whom=main -s USR1 jarvis-line`: pair with an Echo whose volume buttons are held.
    signal.signal(signal.SIGUSR1, lambda *_: line.host.send_signal(signal.SIGWINCH))
    try:
        line.main()
    finally:
        for child in line.children:
            child.terminate()
