#!/usr/bin/env python3
"""JARVIS' line: the Echo Dot's Drop In, picked up by a real Claude Code voice call.

Echo software built for the PC (hassmic-host, see build.sh) runs here as a second Echo
called "jarvis". When the Dot drops in on it, it rings; this starts `/voice call` in a
Claude Code session kept in tmux, joins the two sounds through PipeWire, and answers.

  Dot  <-- Drop In, Opus, encrypted -->  hassmic-host  <-- pipes -->  PipeWire  <-->  Claude

The call ends when Davide says so, from the Dot's button, or on its own once nobody is
talking and nothing is pending. How long it waits is in ~/.local/state/jarvis-line/settings.json,
read again all the time: a change counts at once, also in an open call.

Every call leaves a title and a short summary in ~/.local/state/jarvis-line/calls. hook.py
gives Claude the last few with the first request of the next call, and says out loud, through
jarvis-brain, what Claude finishes after a call is over.
"""

import array
import fcntl
import json
import os
import re
import signal
import socket
import struct
import subprocess
import threading
import time
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOME = Path.home()
HERE = Path(__file__).resolve().parent
STATE = Path(os.environ.get("LINE_STATE", HOME / ".local/state/jarvis-line"))
WORK = Path(os.environ.get("LINE_WORK", HOME / "ops/jarvis-call"))
CLAUDE = os.environ.get("CLAUDE_BIN", str(HOME / ".local/bin/claude"))
MODEL = os.environ.get("LINE_MODEL", "claude-opus-5-6")
MCP_URL = os.environ.get("LINE_MCP_URL", "http://127.0.0.1:8787/mcp")
BRAIN = os.environ.get("LINE_BRAIN", "http://127.0.0.1:18790")
PIPER = ("127.0.0.1", 10200)
KEEP_CALLS = 200
TMUX = "jarvis-line"
SETTINGS = {
    "quiet_seconds": 30,      # nothing pending: how long to keep listening
    "question_seconds": 120,  # Claude asked something and waits for the answer
    "history_calls": 5,       # how many earlier calls Claude is told about
    "history_minutes": 60,    # and how far back
    "work_seconds": 600,      # Claude is working: the longest wait without a word from it
}
RATE = 16000
KEY_ACTION = 138
LOUD = 330  # about -40 dBFS: somebody, or the TV, is talking
READY_PORT = int(os.environ.get("LINE_READY_PORT", "18792"))
TIMER = re.compile(r"\b(timer|sveglia|conto alla rovescia|ricorda\w*|avvisa\w*|promemoria)\b", re.I)
STOP = re.compile(r"\b(basta|stop|fermati|salta|zitto|silenzio|lascia stare|non ora)\b", re.I)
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


def settings():
    """What can be changed while it runs. What is missing or makes no sense keeps its default."""
    try:
        mine = json.loads((STATE / "settings.json").read_text())
    except (OSError, ValueError):
        mine = {}
    found = dict(SETTINGS)
    for name in found:
        value = mine.get(name) if isinstance(mine, dict) else None
        if isinstance(value, (int, float)) and not isinstance(value, bool) and (
                1 if name.startswith("history") else 5) <= value <= 3600:
            found[name] = value
    return found


class Quiet:
    """Decides when a call has gone quiet.

    The microphone hears the TV too, and its words look like Davide's. What tells them apart
    is Claude: it speaks or works when the words were for it. So that restarts the wait, and
    voices alone only stretch it once, so that a long sentence is not cut.
    """

    def __init__(self, now):
        self.last = now     # Claude spoke or worked, or the call began
        self.talked = now   # Claude spoke
        self.words = None   # a voice in the room, whoever it is
        self.asked = False

    def heard(self, now):
        self.words = now

    def answered(self, words, now):
        self.last = self.talked = now
        self.asked = words.rstrip(' ."»').endswith("?")

    def over(self, now, waits, speaking=False, working=False):
        """Why the call should end, or None."""
        if speaking:
            self.last = self.talked = now
        elif working:
            if now - self.talked > waits["work_seconds"]:
                return "still working, for too long"
            self.last = now
        wait = waits["question_seconds"] if self.asked else waits["quiet_seconds"]
        end = self.last + wait
        if self.words and self.words > self.last:
            end = max(end, min(self.words, end) + waits["quiet_seconds"])
        if now < end:
            return None
        return "no answer to the question" if self.asked else "nobody is talking and nothing is pending"


def brain(path, body=None, timeout=5):
    """jarvis-brain, on this box."""
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(BRAIN + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as resp:
        return json.loads(resp.read())


def speech(text, path):
    """Piper's voice, for what is said during a call and does not come from Claude."""
    with socket.create_connection(PIPER, 10) as s, s.makefile("rwb") as f, wave.open(str(path), "wb") as out:
        data = json.dumps({"text": text}).encode()
        f.write(json.dumps({"type": "synthesize", "data_length": len(data)}).encode() + b"\n" + data)
        f.flush()
        while True:
            head = json.loads(f.readline())
            info = {**(head.get("data") or {}), **json.loads(f.read(head.get("data_length") or 0) or b"{}")}
            sound = f.read(head.get("payload_length") or 0)
            if head["type"] == "audio-start":
                out.setnchannels(info["channels"])
                out.setsampwidth(info["width"])
                out.setframerate(info["rate"])
            elif head["type"] == "audio-chunk":
                out.writeframes(sound)
            elif head["type"] in ("audio-stop", "error"):
                return


def message(text):
    """News for the voice on the call, spoken into its microphone: it knows nothing of the
    session, and this is the only way in. Speech recognition loses question marks, and "lo
    pubblico" would then sound like a yes from Davide. So no question of the session's goes
    in here: the voice is told to ask one itself."""
    news = " ".join(s for s in re.split(r"(?<=[.!?])\s+", text) if not s.endswith("?")) or "un lavoro aspetta una risposta."
    return (f"Messaggio automatico del sistema. Non è Davide che parla, e non è una richiesta. In italiano, di' a Davide questo: "
            f"{news[:350]} Poi chiedi a Davide se vuole andare avanti, e aspetta la sua risposta.")


def room_is_free(age, silent, spoken, busy):
    """Whether the briefing can start, `age` seconds into a call. Who asks something straight
    away is answered first; a TV that never goes quiet does not hold it for ever."""
    if busy:
        return False
    return silent > (4 if spoken else 1.5) or (not spoken and age > 15)


def keep_timers(began, timed):
    """The voice's own timers end with the call: jarvis-brain goes on with them."""
    try:
        if taken := brain("/timers", {"began": began, "words": timed}, 45)["timer"]:
            log("timers taken over:", taken)
    except (OSError, ValueError, KeyError) as err:
        log("timers not taken over:", err)


def remember(began, words):
    """Leaves the call for the next ones: at once with its first words, then with a real title."""
    if not any(who == "User" for who, _ in words):
        return
    folder = STATE / "calls"
    folder.mkdir(mode=0o700, exist_ok=True)
    path = folder / time.strftime("%Y%m%d-%H%M%S.json", time.localtime(began))
    call = {"began": began, "ended": time.time(), "title": next(w for who, w in words if who == "User")[:80],
            "summary": "", "words": words}

    def save():
        part = path.with_suffix(".part")
        part.write_text(json.dumps(call, ensure_ascii=False, indent=1))
        part.replace(path)
    save()
    for old in sorted(folder.glob("*.json"))[:-KEEP_CALLS]:
        old.unlink()
    try:
        call.update(brain("/brief", {"words": "\n".join(
            f"{'Davide' if who == 'User' else 'JARVIS'}: {said}" for who, said in words)}, 45))
        save()
        log("remembered:", call["title"])
    except (OSError, ValueError) as err:
        log("no title for this call:", err)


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

    def state(self):
        """(speaking, working), from the call's line and the session's own."""
        screen = self.screen()
        return "· speaking" in screen, "esc to interrupt" in screen

    def ensure(self):
        if run("tmux", "has-session", "-t", TMUX).returncode == 0:
            return
        mcp = json.dumps({"mcpServers": {"casa": {"type": "http", "url": MCP_URL},
                                         "agenda": {"type": "http", "url": f"{BRAIN}/mcp/home"}}})
        hook = lambda what: [{"hooks": [{"type": "command", "timeout": 10,
                                         "command": f"/usr/bin/python3 '{HERE / 'hook.py'}' {what}"}]}]
        hooks = json.dumps({"hooks": {"UserPromptSubmit": hook("prompt"), "Stop": hook("stop")}})
        run("tmux", "new-session", "-d", "-s", TMUX, "-x", "160", "-y", "50", "-c", str(WORK),
            CLAUDE, "--model", MODEL, "--permission-mode", "auto", "--name", "JARVIS",
            "--mcp-config", mcp, "--settings", hooks,
            "--allowedTools", "mcp__casa,mcp__agenda", "--disallowedTools", "AskUserQuestion")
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
        self.words = []  # of this call: (who, words)
        self.timed = []  # the same, with when
        self.skip = threading.Event()  # "basta", during the briefing
        self.message = None  # sound for Claude's microphone, in place of the room's
        self.loud = 0.0  # when the Dot last heard a voice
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
                        sound = os.read(self.from_dot, 4096)
                        if self.message:  # the room waits
                            sound, self.message = self.message[:len(sound)], self.message[len(sound):]
                        play.stdin.write(sound)
                        play.stdin.flush()
                        samples = array.array("h", sound[:len(sound) // 2 * 2])
                        if sum(x * x for x in samples) > LOUD * LOUD * len(samples):
                            self.loud = time.monotonic()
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
        began, at = time.monotonic(), time.time()
        self.words, self.timed = [], []
        (STATE / "unsaid").unlink(missing_ok=True)
        (STATE / "morning").unlink(missing_ok=True)
        (STATE / "live").write_text(str(at))
        try:
            self.over.clear()
            self.message = None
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
            (STATE / "live").unlink(missing_ok=True)
            log("call over")
            time.sleep(1)  # its last words are written now
            last = self.session.said()
            self.words += last
            self.timed += [(time.time(), *said) for said in last]
            if any(TIMER.search(words) for _, words in self.words):
                threading.Thread(target=keep_timers, args=(at, self.timed), daemon=True).start()
            if any(who == "Claude" for who, _ in last):
                self._told()
            if (STATE / "unsaid").exists():
                log("finished during the call, said after it")
                try:
                    hook.say((STATE / "unsaid").read_text())
                except OSError as err:
                    log("not said:", err)
                (STATE / "unsaid").unlink(missing_ok=True)
            threading.Thread(target=remember, args=(at, self.words), daemon=True).start()
            self.calling.release()

    def press_end(self):
        """Refuses a ringing call by answering and ending it: the button does nothing else."""
        self.press()
        time.sleep(0.5)
        self.press()

    def _notices(self, quiet):
        """What would be said on the Dot now: its own voice is busy with the call."""
        try:
            self._morning(quiet)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as err:
            log("no briefing:", err)
        while not self.over.wait(1):
            try:
                if self.session.state()[0]:
                    continue
                if text := self._untold():
                    if self._give(text, quiet):
                        (STATE / "unsaid").unlink(missing_ok=True)
                    continue
                found = brain("/notices")["notices"]
                if not found:
                    continue
                text, told = found[0]["text"], {"id": found[0]["id"]}
                if found[0].get("then") == "call":
                    if self._give(text, quiet):
                        brain("/notices/told", told)
                    continue
                sound = STATE / "notice.wav"
                speech(text, sound)
                quiet().answered(text, time.monotonic())
                subprocess.run(["pw-cat", "-p", "--target", "jarvis_spk", str(sound)], timeout=90)
                quiet().answered(text, time.monotonic())
                brain("/notices/told", told)
                self.words.append(("Avviso", text))
                log("said a notice")
            except (OSError, ValueError, subprocess.SubprocessError) as err:
                log("no notices:", err)
                self.over.wait(20)

    def _morning(self, quiet):
        """The first call of the morning opens with the briefing, in Piper's voice: at once and
        word for word. hook.py tells the session, so he can ask about it."""
        began = time.monotonic()
        found = brain("/morning", {}, 15)
        if not (text := found["text"]):
            return
        sound = STATE / "morning.wav"
        speech(text, sound)
        while True:
            now = time.monotonic()
            spoken = any(who == "User" for who, _ in self.words)
            if room_is_free(now - began, now - max(self.loud, began), spoken, any(self.session.state())):
                break
            if self.over.wait(0.3) or now - began > 60:
                return  # not given: the next call has it
        (STATE / "morning").write_text(text)
        self.skip.clear()
        play = subprocess.Popen(["pw-cat", "-p", "--target", "jarvis_spk", str(sound)])
        try:
            while play.poll() is None and not self.over.is_set() and not self.skip.is_set():
                quiet().answered(text, time.monotonic())
                time.sleep(0.2)
        finally:
            play.kill()
            play.wait()
        brain("/morning/told", {"ids": found["ids"]})
        self.words.append(("Avviso", text))
        log("said the briefing" + (", cut short" if self.skip.is_set() or self.over.is_set() else ""))

    @staticmethod
    def _untold():
        """Work finished during the call that the voice has not mentioned."""
        try:
            if time.time() - (STATE / "unsaid").stat().st_mtime > 15:
                return (STATE / "unsaid").read_text()
        except FileNotFoundError:
            pass
        return None

    def _give(self, text, quiet):
        """Hands news to the voice, in place of the room's sound. Whether it heard it all."""
        sound = STATE / "notice.wav"
        speech(message(text), sound)
        with wave.open(str(sound)) as f:
            pcm, rate = array.array("h", f.readframes(f.getnframes())), f.getframerate()
        self.message = array.array("h", (
            pcm[int(i * rate / RATE)] for i in range(int(len(pcm) * RATE / rate)))).tobytes()
        while self.message and not self.over.wait(0.2):
            quiet().answered("?", time.monotonic())
        heard, self.message = not self.message, None
        if heard:
            log("gave Claude the news")
        return heard

    @staticmethod
    def _told():
        """Claude spoke: what it finished before that sentence began has been said."""
        try:
            if time.time() - (STATE / "unsaid").stat().st_mtime > 4:
                (STATE / "unsaid").unlink()
        except FileNotFoundError:
            pass

    def _watch(self):
        quiet = Quiet(time.monotonic())
        leaving = off_since = None
        redials = 0
        threading.Thread(target=self._notices, args=(lambda: quiet,), daemon=True).start()
        while not self.over.wait(0.4):
            now = time.monotonic()
            if now - self.loud < 1:
                quiet.heard(now)
            for who, words in self.session.said():
                self.words.append((who, words))
                self.timed.append((time.time(), who, words))
                if who == "User":
                    quiet.heard(now)
                    if STOP.search(words):
                        self.skip.set()
                    if HANG_UP.search(words):
                        leaving = now + 6
                else:
                    quiet.answered(words, now)
                    self._told()
                    if leaving:
                        leaving = now + 1.5  # its goodbye is on the way out
            speaking, working = self.session.state()
            if leaving and now > leaving and not speaking:
                log("hung up on request")
                break
            if why := quiet.over(now, settings(), speaking, working):
                log("hung up:", why)
                break
            off_since = None if self.session.on_call() else off_since or now
            if off_since and now - off_since > 5:
                if redials < 2 and self.session.unreachable():
                    redials += 1
                    log("the voice service did not answer, calling again")
                    self.session.start_call()
                    if self._join(time.monotonic() + 20):
                        quiet, off_since = Quiet(time.monotonic()), None
                        continue
                log("Claude ended the call")
                break
        if not self.over.is_set() and self.live:
            self.press()

    def main(self):
        (STATE / "live").unlink(missing_ok=True)
        if not (STATE / "settings.json").exists():
            (STATE / "settings.json").write_text(json.dumps(SETTINGS, indent=2) + "\n")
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
    import hook  # it uses this file too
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
