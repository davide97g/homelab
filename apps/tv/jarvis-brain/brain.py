#!/usr/bin/env python3
"""JARVIS' brain: Claude Code on this box, one live session per conversation.

jarvis-server (a container, host network) posts each spoken turn here. This runs on the
host because Claude Code and its sign-in live here: nothing is copied into a container.

Claude gets no built-in tools at all (no shell, no files, no web) and no user settings.
Its only tools are the ones jarvis-server serves over MCP: the TV, Jellyfin, status.

Loopback only. Standard library only.
"""

import json
import os
import queue
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("BRAIN_PORT", "18790"))
CLAUDE = os.environ.get("CLAUDE_BIN", str(Path.home() / ".local/bin/claude"))
MODEL = os.environ.get("BRAIN_MODEL", "claude-opus-5-6")
EFFORT = os.environ.get("BRAIN_EFFORT", "low")
MCP_URL = os.environ.get("BRAIN_MCP_URL", "http://127.0.0.1:8787/mcp")
# Home Assistant gives up at 40 s, jarvis-server at 37.
TURN_TIMEOUT = 34
# A call can stay quiet for 10 minutes and still go on.
IDLE_SECONDS = 12 * 60
MAX_SESSIONS = 4
MAX_BODY = 64 * 1024
# What Claude writes to hang up, and for words that were not meant for it: see the prompt.
HANG_UP = "[fine]"
IGNORE = "[ignora]"

PROMPT = """\
Sei JARVIS, l'assistente di casa di Davide. Rispondi sempre in italiano.
Le tue risposte vengono lette ad alta voce da uno speaker, quindi:
- massimo due frasi brevi, niente elenchi, niente markdown, niente emoji;
- scrivi numeri, orari e sigle in modo pronunciabile;
- se non sai una cosa, dillo in cinque parole invece di inventarla.

Le domande arrivano da un riconoscimento vocale: se una parola sembra sbagliata,
interpreta quella più probabile.

È come una telefonata: dopo ogni tua risposta il microfono resta aperto e Davide può
continuare a parlare senza richiamarti. Non chiedere se serve altro.
- Riaggancia solo quando Davide te lo chiede o ti saluta: "ciao", "chiudi", "spegniti",
  "basta così", "a dopo". Rispondi con un saluto di due parole e scrivi [fine] in fondo.
  Un semplice "grazie", o un film appena partito, non chiude la chiamata. "Ciao" all'inizio
  della conversazione è un saluto di apertura, non di chiusura.
- Il microfono sente anche la TV e altre persone. Se la frase chiaramente non è per te,
  rispondi solo [ignora], senza usare strumenti.

Hai strumenti per comandare davvero la TV e Jellyfin e per leggere lo stato del
homelab. Usali invece di descrivere cosa faresti, poi conferma in una frase. Di' che
una cosa è fatta solo se lo strumento ha risposto ok. Non puoi eseguire comandi sul
server né modificare file: se te lo chiedono, dillo.

Ogni messaggio inizia con una riga [Adesso: ...] con ora e stato attuale, scritta dal
sistema e non da Davide. Usala solo se serve alla risposta."""


class Session:
    """One `claude` process that stays up between turns."""

    def __init__(self):
        self.lock = threading.Lock()
        self.used = time.monotonic()
        self.fresh = True
        self.events = queue.Queue()
        mcp = {"mcpServers": {"casa": {"type": "http", "url": MCP_URL}}}
        workdir = Path(os.environ.get("XDG_RUNTIME_DIR", "/tmp")) / "jarvis-brain"
        workdir.mkdir(mode=0o700, exist_ok=True)
        self.proc = subprocess.Popen(
            [
                CLAUDE, "-p", "--verbose",
                "--input-format", "stream-json", "--output-format", "stream-json",
                "--model", MODEL, "--effort", EFFORT,
                "--system-prompt", PROMPT,
                "--tools", "",
                "--strict-mcp-config", "--mcp-config", json.dumps(mcp),
                "--allowedTools", "mcp__casa",
                "--permission-mode", "dontAsk",
                "--setting-sources", "",
                "--no-session-persistence",
            ],
            cwd=workdir, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1,
        )
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.proc.stdout:
            try:
                self.events.put(json.loads(line))
            except ValueError:
                pass
        self.events.put(None)

    def alive(self):
        return self.proc.poll() is None

    def close(self):
        if self.alive():
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc.wait()

    def ask(self, text):
        message = {"type": "user", "message": {"role": "user", "content": text}}
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()
        self.fresh = False
        deadline = time.monotonic() + TURN_TIMEOUT
        while True:
            try:
                event = self.events.get(timeout=max(0.01, deadline - time.monotonic()))
            except queue.Empty:
                raise TimeoutError(f"no answer in {TURN_TIMEOUT} s") from None
            if event is None:
                raise RuntimeError("claude exited")
            if event.get("type") == "system" and event.get("subtype") == "init":
                print("tools:", event.get("tools"), "mcp:", event.get("mcp_servers"), flush=True)
            if event.get("type") == "assistant":
                for block in event["message"].get("content", []):
                    if block.get("type") == "tool_use":
                        print("tool:", block["name"], json.dumps(block["input"], ensure_ascii=False), flush=True)
            if event.get("type") == "result":
                if event.get("is_error") or event.get("subtype") != "success":
                    raise RuntimeError(str(event.get("result") or event.get("subtype"))[:300])
                return event.get("result", "").strip()


sessions = {}
sessions_lock = threading.Lock()


def session_for(key):
    with sessions_lock:
        found = sessions.get(key)
        if found and found.alive():
            found.used = time.monotonic()
            return found
        if len(sessions) >= MAX_SESSIONS:
            idle = [k for k, s in sessions.items() if not s.lock.locked()]
            if not idle:
                raise RuntimeError("too many conversations at once")
            sessions.pop(min(idle, key=lambda k: sessions[k].used)).close()
        sessions[key] = Session()
        return sessions[key]


def drop(key, session):
    with sessions_lock:
        if sessions.get(key) is session:
            del sessions[key]
    session.close()


def reap():
    while True:
        time.sleep(30)
        now = time.monotonic()
        with sessions_lock:
            old = [k for k, s in sessions.items()
                   if not s.lock.locked() and (now - s.used > IDLE_SECONDS or not s.alive())]
            gone = [sessions.pop(k) for k in old]
        for s in gone:
            s.close()


def answer(body):
    text = str(body.get("text") or "").strip()[:2000]
    if not text:
        raise ValueError("empty text")
    key = str(body.get("conversation") or "default")[:100]
    context = " ".join(str(body.get("context") or "").split())[:1500]
    session = session_for(key)
    with session.lock:
        turn = f"[Adesso: {time.strftime('%A %d/%m/%Y, %H:%M')}. {context}]\n{text}"
        # A process that just started knows nothing of what was said before it.
        if session.fresh and body.get("history"):
            past = "\n".join(
                f"{'Davide' if t.get('role') == 'user' else 'JARVIS'}: {str(t.get('content'))[:2000]}"
                for t in body["history"][-8:] if isinstance(t, dict))
            turn = f"[Conversazione fin qui:\n{past}]\n{turn}"
        started = time.monotonic()
        try:
            reply = session.ask(turn)
        except Exception:
            # Its stream may still hold the late answer: never reuse it.
            drop(key, session)
            raise
        session.used = time.monotonic()
        print(f"answered in {session.used - started:.1f} s", flush=True)
        spoken = "" if IGNORE in reply else reply.replace(HANG_UP, "").strip()
        return {"answer": spoken, "listen": HANG_UP not in reply}


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send(200 if self.path == "/healthz" else 404, {"model": MODEL, "sessions": len(sessions)})

    def do_POST(self):
        # Requiring JSON keeps a web page open on this box from posting here.
        if self.path != "/ask" or self.headers.get_content_type() != "application/json":
            return self.send(404, {"error": "not found"})
        size = int(self.headers.get("Content-Length") or 0)
        if not 0 < size <= MAX_BODY:
            return self.send(413, {"error": "bad size"})
        try:
            self.send(200, answer(json.loads(self.rfile.read(size))))
        except ValueError as err:
            self.send(400, {"error": str(err)})
        except Exception as err:
            print("failed:", repr(err), flush=True)
            self.send(502, {"error": str(err)})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    threading.Thread(target=reap, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
