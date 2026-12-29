"""Jobs: longer work JARVIS hands to a second Claude Code, in the background.

The worker has everything Davide's account on this box has: shell, files, Docker. It runs
in Claude Code's auto mode, whose own checks stay on. Two things wait for a spoken yes,
and it is this file that enforces them, not the model: starting a job and publishing it.
The yes has to come in a later sentence than the question, because the microphone also
hears the TV. Until it is published, a job's git cannot push to a remote server.
"""

import json
import os
import re
import subprocess
import threading
import time
import uuid
from pathlib import Path

CLAUDE = os.environ.get("CLAUDE_BIN", str(Path.home() / ".local/bin/claude"))
MODEL = os.environ.get("BRAIN_JOB_MODEL", "claude-opus-5-6")
PROJECTS = Path(os.environ.get("BRAIN_PROJECTS", str(Path.home() / "projects")))
STATE = Path(os.environ.get("BRAIN_STATE", str(Path.home() / ".local/state/jarvis-brain/jobs.json")))
MAX_RUNNING = 2
MAX_SECONDS = 60 * 60
KEEP = 50
READY = "PUBBLICABILE"

WORKER = """\
You are the worker behind JARVIS, Davide's voice assistant, on his home server (Debian).
He asked for this job out loud and is not at a keyboard: nobody can answer questions, so
make sensible choices and finish. His words went through speech recognition, so read
odd words as the likeliest thing he meant.

- Do only what was asked. Many live sites and their data are on this machine: leave
  anything the job does not name alone. If it needs deleting data or something that cannot
  be undone and he did not ask for exactly that, stop and say so instead.
- Never print or commit secrets. Davide's homelab repository is public.
- In a git repository, follow its CLAUDE.md and README, test what you change, and commit
  on the current branch. Do not push or deploy: that happens later, after his yes.
- Your final message is read aloud. Write it in Italian, at most two short sentences, no
  markdown, no paths, no code: what you did, and honestly what does not work. If there are
  commits ready to be pushed to a remote, add a last line with only: PUBBLICABILE"""

PUBLISH = """\
Davide has just said yes, out loud, to publishing this job. Bring the branch up to date
with the remote's default branch, run the checks again, and push your commits to the
remote's default branch. Never force-push. If there is a conflict you cannot resolve
safely, or a check fails, do not push. If a deploy starts from the push and you can see
its result from here, wait for it. Then report in the same spoken style, without the last
line."""

# Any push to a server fails while a job is not published.
NO_PUSH = {"GIT_CONFIG_COUNT": "4"}
for _i, _prefix in enumerate(("git@", "ssh://", "https://", "http://")):
    NO_PUSH[f"GIT_CONFIG_KEY_{_i}"] = "url.not-published-yet://.pushInsteadOf"
    NO_PUSH[f"GIT_CONFIG_VALUE_{_i}"] = _prefix


def _tool(name, description, required=(), **properties):
    return {"name": name, "description": description, "inputSchema": {
        "type": "object", "required": list(required),
        "properties": {k: {"type": "string", "description": v} for k, v in properties.items()}}}


TOOLS = [
    _tool("prepara_lavoro",
          "Prepara un lavoro per il secondo Claude, che ha accesso completo al server: scrivere o "
          "modificare codice, creare un progetto, installare, controllare o sistemare qualcosa sul "
          "mini PC. Non parte ancora: serve il sì di Davide.",
          ("titolo", "compito"),
          titolo="Due o quattro parole, pronunciabili.",
          compito="Tutto quello che serve sapere, completo: chi lo esegue non ha sentito la conversazione.",
          progetto="Nome della cartella del progetto, esistente o nuovo, minuscolo con trattini. Il codice "
                   "del server e di JARVIS è in \"homelab\". Vuoto se il lavoro non riguarda un progetto.",
          continua="Id di un lavoro finito da riprendere, se è una modifica a quello."),
    _tool("avvia_lavoro", "Avvia un lavoro preparato. Solo dopo che Davide ha detto sì.", ("id",), id="Id del lavoro."),
    _tool("pubblica_lavoro",
          "Pubblica un lavoro finito: finisce su GitHub e, per homelab, va subito online. Solo dopo che "
          "Davide ha detto sì alla pubblicazione.", ("id",), id="Id del lavoro."),
    _tool("ferma_lavoro", "Ferma un lavoro in corso, o annulla uno preparato.", ("id",), id="Id del lavoro."),
    _tool("stato_lavori", "Elenca i lavori recenti, a che punto sono e com'è finita, e i progetti esistenti."),
]


class Refused(Exception):
    """Told to the model as the tool's answer."""


class Jobs:
    def __init__(self):
        self.lock = threading.RLock()
        self.jobs = {}
        self.notices = []
        if STATE.exists():
            saved = json.loads(STATE.read_text())
            self.jobs, self.notices = saved["jobs"], saved["notices"]
        for job in self.jobs.values():
            if job["state"] in ("running", "publishing"):
                self._stop_unit(job)
                self._finish(job, "failed", "Il lavoro si è interrotto perché mi sono riavviato.")
        self._save()

    def _save(self):
        STATE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        for old in list(self.jobs)[:-KEEP]:
            if self.jobs[old]["state"] not in ("running", "publishing"):
                del self.jobs[old]
        part = STATE.with_suffix(".part")
        part.write_text(json.dumps({"jobs": self.jobs, "notices": self.notices}, ensure_ascii=False, indent=1))
        part.replace(STATE)

    # --- what Claude can call. `heard` is when the sentence being answered arrived.

    def call(self, name, args, heard):
        with self.lock:
            try:
                handler = {"prepara_lavoro": self.prepare, "avvia_lavoro": self.start,
                           "pubblica_lavoro": self.publish, "ferma_lavoro": self.stop,
                           "stato_lavori": self.status}.get(name)
                if not handler:
                    raise Refused("strumento sconosciuto")
                result = {"ok": True, **handler(args, heard)}
            except Refused as err:
                result = {"ok": False, "error": str(err)}
            self._save()
        print("job tool:", name, json.dumps(args, ensure_ascii=False)[:500], result, flush=True)
        return result

    def _job(self, args):
        job = self.jobs.get(str(args.get("id") or ""))
        if not job:
            raise Refused("lavoro inesistente: guarda stato_lavori")
        return job

    def prepare(self, args, heard):
        task = str(args.get("compito") or "").strip()
        title = " ".join(str(args.get("titolo") or "").split())[:80]
        project = str(args.get("progetto") or "").strip()
        if not task or not title:
            raise Refused("servono titolo e compito")
        if project and not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,60}", project):
            raise Refused("nome del progetto non valido: minuscole, cifre e trattini")
        previous = None
        if args.get("continua"):
            previous = self._job({"id": args["continua"]})
            if previous["state"] in ("proposed", "running", "publishing") or not previous.get("dir"):
                raise Refused("quel lavoro non si può riprendere adesso")
            project = previous["project"]
        number = str(max((int(i) for i in self.jobs), default=0) + 1)
        self.jobs[number] = {
            "id": number, "title": title, "task": task, "project": project, "state": "proposed",
            "asked": time.time(), "result": "", "ready": False,
            "session": previous["session"] if previous else str(uuid.uuid4()),
            "dir": previous["dir"] if previous else None, "resume": bool(previous),
        }
        return {"id": number, "adesso": "Di' a Davide in una frase cosa farà il lavoro e chiedi se parte."}

    def _need_yes(self, job, heard):
        if heard <= job["asked"]:
            raise Refused("Davide non ha ancora risposto: chiediglielo e aspetta la prossima frase")

    def _need_room(self):
        if sum(j["state"] in ("running", "publishing") for j in self.jobs.values()) >= MAX_RUNNING:
            raise Refused(f"ci sono già {MAX_RUNNING} lavori in corso")

    def start(self, args, heard):
        job = self._job(args)
        if job["state"] != "proposed":
            raise Refused(f"non è da avviare, è {job['state']}")
        self._need_yes(job, heard)
        self._need_room()
        job["dir"] = job["dir"] or str(self._workdir(job))
        self._run(job, "running", job["task"], NO_PUSH)
        return {"adesso": "È partito. Davide sarà avvisato a voce alla fine."}

    def publish(self, args, heard):
        job = self._job(args)
        if job["state"] != "done" or not job["ready"]:
            raise Refused("questo lavoro non ha niente da pubblicare")
        self._need_yes(job, heard)
        self._need_room()
        job["resume"] = True
        self._run(job, "publishing", PUBLISH, {})
        return {"adesso": "La pubblicazione è partita. Davide sarà avvisato a voce alla fine."}

    def stop(self, args, heard):
        job = self._job(args)
        if job["state"] not in ("proposed", "running", "publishing"):
            raise Refused("non è in corso")
        running = job["state"] != "proposed"
        job["state"] = "stopped"
        if running:
            self._stop_unit(job)
        return {}

    def status(self, args, heard):
        keys = ("id", "title", "project", "state", "result", "ready")
        return {"lavori": [{k: j[k] for k in keys} for j in list(self.jobs.values())[-8:]],
                "progetti": sorted(p.name for p in PROJECTS.iterdir() if p.is_dir() and p.name[0] != ".")}

    def context(self):
        """The line Claude sees with every sentence, so a bare "sì" makes sense."""
        with self.lock:
            lines = []
            for job in list(self.jobs.values())[-6:]:
                if time.time() - job["asked"] > 12 * 3600:
                    continue
                state = {"proposed": "aspetta il sì per partire", "running": "in corso",
                         "publishing": "in pubblicazione", "failed": "fallito", "stopped": "fermato",
                         "published": "pubblicato", "done": "finito"}[job["state"]]
                if job["state"] == "done" and job["ready"]:
                    state = "finito, aspetta il sì per la pubblicazione"
                lines.append(f"lavoro {job['id']} \"{job['title']}\": {state}")
            return "; ".join(lines)

    # --- running one

    def _workdir(self, job):
        if not job["project"]:
            return Path.home()
        project = PROJECTS / job["project"]
        if not project.exists():
            project.mkdir(parents=True)
            subprocess.run(["git", "init", "-q"], cwd=project, check=True)
            return project
        if not (project / ".git").exists():
            return project
        # An existing repository: a branch in a folder of its own, so its checkout stays as it is.
        def git(*args):
            return subprocess.run(["git", *args], cwd=project, capture_output=True, text=True, timeout=20,
                                  env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        if git("rev-parse", "-q", "--verify", "HEAD").returncode:
            return project
        base = "HEAD"
        try:
            # Public repositories need no key over HTTPS; the box's GitHub key opens only one.
            https = ("-c", "url.https://github.com/.insteadOf=git@github.com:", "-c", "credential.helper=")
            if git("remote").stdout.strip() and (
                git(*https, "fetch", "-q", "origin").returncode == 0
                or git("fetch", "-q", "origin").returncode == 0
            ):
                if git("rev-parse", "-q", "--verify", "origin/HEAD").returncode == 0:
                    base = "origin/HEAD"
        except subprocess.TimeoutExpired:
            pass
        name = f"{job['project']}-{job['id']}-{job['session'][:4]}"
        tree = PROJECTS / ".jarvis" / name
        made = git("worktree", "add", "-q", "--no-track", "-b", f"jarvis/{name}", str(tree), base)
        if made.returncode:
            raise Refused("non riesco a preparare una copia del progetto: " + made.stderr.strip()[:200])
        return tree

    @staticmethod
    def _unit(job):
        return f"jarvis-job-{job['session'][:8]}"

    def _stop_unit(self, job):
        subprocess.run(["systemctl", "--user", "stop", self._unit(job)], capture_output=True, timeout=30)

    def _run(self, job, state, prompt, extra_env):
        env = {"PATH": f"{Path.home()}/.local/bin:{Path.home()}/.bun/bin:/usr/local/bin:/usr/bin:/bin",
               "GIT_TERMINAL_PROMPT": "0", **extra_env}
        command = ["systemd-run", "--user", "--quiet", "--pipe", "--wait", "--collect",
                   f"--unit={self._unit(job)}", f"--working-directory={job['dir']}",
                   "-p", "MemoryMax=8G", "-p", f"RuntimeMaxSec={MAX_SECONDS}",
                   *(f"--setenv={k}={v}" for k, v in env.items()),
                   CLAUDE, "-p", "--output-format", "json", "--model", MODEL,
                   "--permission-mode", "auto", "--append-system-prompt", WORKER,
                   *(["--resume", job["session"]] if job["resume"] else ["--session-id", job["session"]])]
        proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True)
        job["state"] = state
        threading.Thread(target=self._wait, args=(job, state, proc, prompt), daemon=True).start()

    def _wait(self, job, state, proc, prompt):
        out, err = proc.communicate(prompt)
        try:
            result = json.loads(out)
            if isinstance(result, list):
                result = result[-1]
            ok = result.get("subtype") == "success" and not result.get("is_error")
            text = str(result.get("result") or "").strip()
        except ValueError:
            ok, text = False, ""
        with self.lock:
            if job["state"] != state:
                return  # stopped meanwhile
            print(f"job {job['id']} {state}: ok={ok} {text[:300]} {err.strip()[-300:]}", flush=True)
            job["ready"] = state == "running" and ok and bool(re.search(rf"^\W*{READY}\W*$", text, re.M))
            text = re.sub(rf"^\W*{READY}\W*$", "", text, flags=re.M).strip()
            done = "done" if state == "running" else "published"
            self._finish(job, done if ok else "failed",
                         text if ok else "Il lavoro non è arrivato in fondo.")
            self._save()

    def _finish(self, job, state, text):
        job.update(state=state, result=text[:1500], asked=time.time())
        say = f"{job['title']}. {text[:600]}" + (" La pubblico?" if job["ready"] and state == "done" else "")
        self.notices.append({"id": str(uuid.uuid4()), "text": say})
        self.notices = self.notices[-5:]

    def pending(self):
        with self.lock:
            return list(self.notices)

    def told(self, notice):
        with self.lock:
            # The question was only asked now: an earlier sentence is no answer to it.
            for job in self.jobs.values():
                if job["state"] == "done" and job["ready"]:
                    job["asked"] = max(job["asked"], time.time())
            self.notices = [n for n in self.notices if n["id"] != notice]
            self._save()
