"""Home: what JARVIS does by itself or keeps in mind, for both ways of talking to it.

Timers and reminders, the shopping list (Home Assistant's own, so it is in its app too),
the air conditioners, finding a scene in a film, and speaking first: alerts from
Alertmanager and what Radarr and Sonarr bring in. Whatever has to be said out loud becomes
a notice; Home Assistant says it on the Echo Dot, or jarvis-line does during a call.

State, and the few settings, are in ~/.local/state/jarvis-brain/home.json.
"""

import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

CLAUDE = os.environ.get("CLAUDE_BIN", str(Path.home() / ".local/bin/claude"))
STATE = Path(os.environ.get("HOME_STATE", str(Path.home() / ".local/state/jarvis-brain/home.json")))
SERVER = os.environ.get("JARVIS_URL", "http://127.0.0.1:8787")
HOME_ASSISTANT = os.environ.get("HA_URL", "http://127.0.0.1:8123")
ALERTMANAGER = os.environ.get("ALERTMANAGER_URL", "http://127.0.0.1:9093")
SCENE_MODEL = os.environ.get("BRAIN_SCENE_MODEL", "claude-sonnet-5-6")
BRIEF_MODEL = os.environ.get("BRAIN_BRIEF_MODEL", "claude-haiku-5-5")
LIST = "todo.shopping_list"

SETTINGS = {
    # Alerts, downloads and finished work wait for the morning. Timers and reminders do not.
    "night": ["23:00", "08:00"],
    "climate_hosts": [],
    # The first call between these hours opens with the briefing. Two equal times: never.
    "morning": ["05:00", "12:00"],
}

# Alertmanager's summaries are written for a terminal. None: Telegram is enough.
ALERTS = {
    "Watchdog": None,
    "RebootRequired": None,
    "AptUpgradesPending": None,
    "HostDown": "Il mini PC non risponde al controllo.",
    "EthernetLinkFlapping": "La rete del mini PC va e viene.",
    "EthernetErrors": "La scheda di rete del mini PC dà errori.",
    "MemoryPressure": "Il mini PC ha quasi finito la memoria.",
    "DiskFillingUp": "Il disco del mini PC è pieno al novanta per cento.",
    "LokiDown": "I log del server non vengono più salvati.",
    "VideogiochiApiDown": "Le classifiche dei videogiochi non rispondono.",
    "SmartPlugDown": "La presa che misura i consumi del server non risponde.",
    "CPUHot": "Il mini PC è sotto sforzo e molto caldo da più di mezz'ora.",
    "CoolingWeak": "Il mini PC è caldo anche se lavora poco. Controlla ventola e polvere.",
    "NasDown": "Il NAS non risponde da dieci minuti.",
    "NasPoolFillingUp": "Il NAS è pieno al novanta per cento.",
    "NasRaidDegraded": "Attenzione: nel NAS manca un disco del RAID.",
    "NasCpuHot": "Il NAS è molto caldo da più di mezz'ora.",
    "DiskHot": "Un disco è troppo caldo da più di mezz'ora.",
    "DiskSmartFailing": "Attenzione: un disco si sta rompendo. Controlla i backup.",
    "DiskSectorsReallocated": "Un disco comincia ad avere settori rovinati.",
    "HostMetricsMissing": "Mancano le misure del mini PC.",
    "BackupFailed": "Il backup di stanotte è fallito.",
    "BackupStale": "Non c'è un backup riuscito da più di trenta ore.",
    "NasBackupFailed": "Il backup del NAS, foto comprese, è fallito.",
    "NasBackupStale": "Il backup del NAS non riesce da più di trenta ore.",
    "BackupMetricsMissing": "Non so più se i backup funzionano.",
    "RestoreDrillFailed": "La prova di ripristino dei backup è fallita.",
    "RestoreDrillStale": "La prova di ripristino dei backup non gira da otto giorni.",
    "NasDeployFailed": "Un'app sul NAS non si è aggiornata.",
    "BoxDeployFailed": "Un aggiornamento sul mini PC non è riuscito. È tornata la versione di prima.",
    "BoxScriptsDrift": None,
    "Diagnosis": None,
    "RunawayContainer": None,
    "RunawayProcess": None,
    "UnitCpuMetricsStale": None,
    "ContainerRestartLoop": "Un servizio continua a riavviarsi: {name}.",
    "OutOfMemoryKill": "Un programma è stato chiuso perché mancava memoria.",
    "BoxDeployLoopStale": "Gli aggiornamenti del mini PC sono fermi.",
    "NasDeployLoopStale": "Gli aggiornamenti delle app sul NAS sono fermi.",
    "PublicSiteDown": "Il sito {service} non risponde.",
}

DAYS = ("lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica")
MONTHS = ("gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre",
          "novembre", "dicembre")
SKY = {"clear-night": "sereno", "cloudy": "nuvoloso", "exceptional": "tempo insolito", "fog": "nebbia",
       "hail": "grandine", "lightning": "temporali", "lightning-rainy": "temporali", "partlycloudy": "poco nuvoloso",
       "pouring": "pioggia forte", "rainy": "pioggia", "snowy": "neve", "snowy-rainy": "neve e pioggia",
       "sunny": "sole", "windy": "vento", "windy-variant": "vento e nuvole"}
MODES = {"auto": "1", "deumidifica": "2", "freddo": "3", "caldo": "4", "ventola": "6"}


def _tool(name, description, required=(), **properties):
    return {"name": name, "description": description, "inputSchema": {
        "type": "object", "required": list(required), "properties": {
            k: v if isinstance(v, dict) else {"type": "string", "description": v}
            for k, v in properties.items()}}}


TOOLS = [
    _tool("timer", "Fa partire un timer: alla fine lo dice l'Echo Dot, anche a chiamata chiusa.", ("secondi",),
          secondi={"type": "integer", "description": "Durata, da 5 secondi a 24 ore."},
          nome="Per cosa, es. \"pasta\". Facoltativo."),
    _tool("promemoria", "Ricorda qualcosa a voce a una certa ora, anche nei giorni prossimi.", ("quando", "testo"),
          quando="Data e ora locali, es. 2026-12-31T18:30.",
          testo="La frase da dire, già rivolta a Davide: \"chiama il dentista\".",
          ripeti={"type": "string", "enum": ["mai", "ogni giorno", "giorni feriali", "ogni settimana"]}),
    _tool("elenca_promemoria", "Elenca timer e promemoria attivi."),
    _tool("cancella_promemoria", "Cancella un timer o un promemoria.", ("id",), id="Da elenca_promemoria."),
    _tool("lista_spesa", "La lista della spesa, la stessa dell'app di Home Assistant.", ("azione",),
          azione={"type": "string", "enum": ["leggi", "aggiungi", "togli"]},
          voci={"type": "array", "items": {"type": "string"}, "description": "Le cose da aggiungere o togliere."}),
    _tool("clima", "I climatizzatori di casa: senza altri campi li legge tutti. Comanda solo la stanza che Davide "
          "ha nominato, o la sua se non ne nomina; le stanze di altre persone solo se lo chiede chiaramente.",
          stanza="Il nome come appare leggendoli.",
          acceso={"type": "boolean"},
          gradi={"type": "number", "description": "Da 10 a 32."},
          modo={"type": "string", "enum": list(MODES)}),
    _tool("trova_scena", "Trova il minuto di una scena in un film o episodio della libreria leggendone i sottotitoli, "
          "e se chiesto la mette sulla TV. Usa questo e non internet. Ci mette circa dieci secondi, fino a un minuto la prima volta per un film grande.",
          ("titolo", "scena"),
          titolo="Il titolo, es. \"Spider-Man Brand New Day\".",
          scena="Cosa succede nella scena, con i nomi dei personaggi e le frasi che Davide ricorda.",
          avvia={"type": "boolean", "description": "true per farla partire sulla TV."}),
]


class Refused(Exception):
    """Told to the model as the tool's answer."""


def fetch(url, body=None, headers=None, timeout=10):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data, {"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(request, timeout=timeout) as resp:
        return json.loads(resp.read() or b"null")


def ask_claude(system, text, model, timeout):
    """One question, no tools, answered as JSON."""
    done = subprocess.run(
        [CLAUDE, "-p", "--output-format", "json", "--model", model, "--effort", "low", "--system-prompt", system,
         "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"],
        input=text, capture_output=True, text=True, timeout=timeout, cwd="/tmp")
    result = json.loads(done.stdout)
    if isinstance(result, list):
        result = result[-1]
    if result.get("is_error"):
        raise RuntimeError(str(result.get("result"))[:200])
    return json.loads(re.search(r"\{.*\}", result["result"], re.S).group())


def clock(seconds):
    return f"{int(seconds) // 3600}:{int(seconds) // 60 % 60:02}:{int(seconds) % 60:02}"


def cues(srt):
    """Subtitles as short lines the model can read: [h:mm:ss] words."""
    lines = []
    for block in re.split(r"\r?\n\s*\r?\n", srt):
        found = re.search(r"(\d+):(\d\d):(\d\d)[,.]\d+ -->[^\n]*\n(.*)", block, re.S)
        if found:
            h, m, s, words = found.groups()
            words = " ".join(re.sub(r"<[^>]+>|\{[^}]+\}", "", words).split())
            if words:
                lines.append(f"[{int(h)}:{m}:{s}] {words}")
    return lines


def next_time(at, repeat, now):
    """The next time of a repeated reminder, or None."""
    step = {"ogni giorno": 1, "giorni feriali": 1, "ogni settimana": 7}.get(repeat)
    if not step:
        return None
    when = datetime.fromtimestamp(at)
    while when.timestamp() <= now or (repeat == "giorni feriali" and when.weekday() > 4):
        when += timedelta(days=step)  # local time: the hour survives a clock change
    return when.timestamp()


def is_night(night, now):
    start, end = night
    at = now.strftime("%H:%M")
    return start <= at or at < end if start > end else start <= at < end


def _firing():
    """{alert: what to say about it}, without the ones Telegram is enough for."""
    firing = {}
    for alert in fetch(f"{ALERTMANAGER}/api/v2/alerts?active=true&silenced=false&inhibited=false", timeout=4):
        labels = alert["labels"]
        text = ALERTS.get(labels["alertname"], "C'è un avviso nuovo dal server: guarda Telegram.")
        if text:
            firing[alert["fingerprint"]] = text.format_map({"service": "", **labels})
    return firing


class Home:
    def __init__(self):
        self.lock = threading.RLock()
        self.data = {"settings": {}, "reminders": {}, "notices": [], "alerts": None, "imports": {}}
        if STATE.exists():
            self.data.update(json.loads(STATE.read_text()))
        self.data["settings"] = {**SETTINGS, **self.data["settings"]}
        self.keys = {}
        self.rung = []
        self.spoken = {}  # alert: when it was last said, for the ones that come and go
        self.arrived = {}  # title: [number of files, when the last one came]
        self._save()

    def _save(self):
        STATE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        part = STATE.with_suffix(".part")
        part.write_text(json.dumps(self.data, ensure_ascii=False, indent=1))
        part.replace(STATE)

    def set_night(self, hours):
        """When not to speak first, from the hub's page. Two equal times: never quiet."""
        if not (isinstance(hours, list) and len(hours) == 2
                and all(isinstance(h, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", h) for h in hours)):
            raise ValueError("night: two times, like 23:00")
        with self.lock:
            self.data["settings"]["night"] = hours
            self._save()

    # --- notices

    def say(self, text, then=None, wait=True, hours=24):
        """`then` "call": opens a call after it, for an answer. `wait`: not at night. After
        `hours` it is old news: the Dot may have been off."""
        with self.lock:
            self.data["notices"] = [*self.data["notices"], {
                "id": str(uuid.uuid4()), "text": text[:700], "then": then, "wait": wait, "at": time.time(),
                "until": time.time() + hours * 3600}][-10:]
            self._save()

    def pending(self):
        with self.lock:
            night = is_night(self.data["settings"]["night"], datetime.now())
            return [n for n in self.data["notices"]
                    if n.get("until", 0) > time.time() and not (night and n["wait"])]

    def told(self, notice):
        with self.lock:
            self.data["notices"] = [n for n in self.data["notices"] if n["id"] != notice]
            self._save()

    # --- the morning briefing

    def morning(self):
        """What the first call of the morning opens with, or None. It counts as given only
        after morning_told: a call that ends at once does not use it up."""
        now = datetime.now()
        with self.lock:
            start, end = self.data["settings"]["morning"]
            if not start <= now.strftime("%H:%M") < end or self.data.get("briefed") == str(now.date()):
                return {"text": None, "ids": []}
            # What waited for the end of the night. Questions keep their own call.
            waiting = [n for n in self.data["notices"] if n.get("until", 0) > time.time() and n["then"] != "call"]
        with ThreadPoolExecutor(4) as pool:
            parts = [pool.submit(self._try, part) for part in (self._weather, self._today, self._groceries)]
            health = pool.submit(self._try, self._health, [n["text"] for n in waiting])
            found = [p.result() for p in parts]
            health = health.result()
        lines = [f"Buongiorno Davide. È {DAYS[now.weekday()]} {now.day} {MONTHS[now.month - 1]}.", *found[:2]]
        if waiting:
            lines += ["Stanotte:", *(n["text"] for n in waiting)]
        lines += [health, found[2]]
        return {"text": " ".join(line for line in lines if line), "ids": [n["id"] for n in waiting]}

    def morning_told(self, ids):
        with self.lock:
            self.data["briefed"] = str(datetime.now().date())
            self.data["notices"] = [n for n in self.data["notices"] if n["id"] not in ids]
            self._save()

    @staticmethod
    def _try(part, *args):
        """A source that does not answer is left out, never guessed."""
        try:
            return part(*args)
        except Exception as err:
            print(f"briefing without {part.__name__}: {err!r}", flush=True)
            return None

    @staticmethod
    def _weather():
        today = fetch(f"{HOME_ASSISTANT}/api/jarvis/weather", {}, timeout=4)["today"]
        text = f"Oggi {SKY.get(today['condition'], today['condition'])}"
        if today.get("templow") is not None:
            return f"{text}, tra {round(today['templow'])} e {round(today['temperature'])} gradi."
        return f"{text}, massima {round(today['temperature'])} gradi."

    def _today(self):
        midnight = datetime.combine(datetime.now().date() + timedelta(days=1), datetime.min.time()).timestamp()
        with self.lock:
            rows = sorted((r["at"], r["name"]) for r in self.data["reminders"].values()
                          if not r["timer"] and r["at"] < midnight)
        said = [f"alle {datetime.fromtimestamp(at).strftime('%H:%M')}, {name}" for at, name in rows[:4]]
        return f"Promemoria di oggi: {'; '.join(said)}." if said else None

    def _groceries(self):
        items = fetch(f"{HOME_ASSISTANT}/api/jarvis/todo",
                      {"service": "get_items", "entity_id": LIST, "data": {}}, timeout=4)["items"]
        count = sum(i["status"] == "needs_action" for i in items)
        return f"Nella lista della spesa {'c’è una cosa' if count == 1 else f'ci sono {count} cose'}." if count else None

    @staticmethod
    def _health(said):
        texts = dict.fromkeys(_firing().values())
        new = [t for t in texts if t not in said][:3]
        if new:
            return "Sul server: " + " ".join(new)
        return None if texts else "Nessun problema sul server."

    # --- tools

    def call(self, name, args):
        handler = {"timer": self.timer, "promemoria": self.remind, "elenca_promemoria": self.reminders,
                   "cancella_promemoria": self.forget, "lista_spesa": self.shopping, "clima": self.climate,
                   "trova_scena": self.scene}.get(name)
        try:
            if not handler:
                raise Refused("strumento sconosciuto")
            result = {"ok": True, **handler(args)}
        except Refused as err:
            result = {"ok": False, "error": str(err)}
        except (OSError, ValueError, KeyError, RuntimeError, AttributeError, subprocess.SubprocessError) as err:
            result = {"ok": False, "error": f"non ha funzionato: {err!r}"[:300]}
        print("home tool:", name, json.dumps(args, ensure_ascii=False)[:300], str(result)[:300], flush=True)
        return result

    def _add(self, reminder):
        with self.lock:
            if len(self.data["reminders"]) >= 100:
                raise Refused("ci sono già cento promemoria")
            number = str(max((int(i) for i in self.data["reminders"]), default=0) + 1)
            self.data["reminders"][number] = reminder
            self._save()
        return {"id": number, "suona": datetime.fromtimestamp(reminder["at"]).strftime("%A %d/%m %H:%M:%S")}

    def timer(self, args):
        seconds = int(args["secondi"])
        if not 5 <= seconds <= 86400:
            raise Refused("da 5 secondi a 24 ore")
        name = " ".join(str(args.get("nome") or "").split())[:60]
        return self._add({"at": time.time() + seconds, "repeat": "mai", "timer": True, "name": name,
                          "text": f"Il timer {name} è finito." if name else "Il timer è finito."})

    def remind(self, args):
        at = datetime.fromisoformat(str(args["quando"])).timestamp()
        if at < time.time() - 30:
            raise Refused("quell'ora è già passata")
        text = " ".join(str(args["testo"]).split())[:300]
        if not text:
            raise Refused("manca il testo")
        return self._add({"at": at, "repeat": args.get("ripeti") or "mai", "timer": False, "name": text,
                          "text": f"Davide, promemoria: {text}"})

    def reminders(self, _args):
        now = time.time()
        with self.lock:
            rows = sorted(self.data["reminders"].items(), key=lambda r: r[1]["at"])
        return {"attivi": [{
            "id": i, "tipo": "timer" if r["timer"] else "promemoria", "nome": r["name"], "ripeti": r["repeat"],
            "quando": datetime.fromtimestamp(r["at"]).strftime("%A %d/%m %H:%M"),
            "mancano_secondi": round(r["at"] - now)} for i, r in rows]}

    def forget(self, args):
        with self.lock:
            gone = self.data["reminders"].pop(str(args.get("id")), None)
            self._save()
        if not gone:
            raise Refused("non esiste: guarda elenca_promemoria")
        return {"cancellato": gone["name"]}

    def shopping(self, args):
        def todo(service, **data):
            return fetch(f"{HOME_ASSISTANT}/api/jarvis/todo", {"service": service, "entity_id": LIST, "data": data})
        items = [" ".join(str(i).split())[:80] for i in args.get("voci") or [] if str(i).strip()][:30]
        if args["azione"] == "aggiungi":
            for item in items:
                todo("add_item", item=item)
        elif args["azione"] == "togli":
            here = {i["summary"].lower(): i["summary"] for i in todo("get_items")["items"]}
            missing = [i for i in items if i.lower() not in here]
            if missing:
                raise Refused(f"non in lista: {', '.join(missing)}. C'è: {', '.join(here.values())}")
            for item in items:
                todo("remove_item", item=here[item.lower()])
        return {"lista": [i["summary"] for i in todo("get_items")["items"] if i["status"] == "needs_action"]}

    # --- Daikin's own local API

    @staticmethod
    def _daikin(host, path, **params):
        url = f"http://{host}/{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
        with urllib.request.urlopen(url, timeout=5) as resp:
            found = dict(p.split("=", 1) for p in resp.read().decode().split(",") if "=" in p)
        if found.get("ret") != "OK":
            raise RuntimeError(f"il climatizzatore ha risposto {found.get('ret')}")
        return found

    def _unit(self, host):
        info = self._daikin(host, "common/basic_info")
        now = self._daikin(host, "aircon/get_control_info")
        room = self._daikin(host, "aircon/get_sensor_info")
        modes = {v: k for k, v in MODES.items()} | {"0": "auto", "7": "auto"}
        return {"stanza": urllib.parse.unquote(info["name"]), "acceso": now["pow"] == "1",
                "modo": modes.get(now["mode"], now["mode"]), "gradi": now["stemp"],
                "gradi_nella_stanza": room.get("htemp")}, now

    def climate(self, args):
        units = {}
        for host in self.data["settings"]["climate_hosts"]:
            try:
                units[host] = self._unit(host)
            except (OSError, RuntimeError, KeyError):
                continue
        if not units:
            raise Refused("nessun climatizzatore risponde")
        if not any(args.get(k) is not None for k in ("acceso", "gradi", "modo")):
            return {"climatizzatori": [u for u, _ in units.values()]}
        name = str(args.get("stanza") or "").strip().lower()
        host = next((h for h, (u, _) in units.items() if u["stanza"].lower() == name), None)
        if not host:
            raise Refused("quale stanza? " + ", ".join(u["stanza"] for u, _ in units.values()))
        now = units[host][1]
        mode = MODES[args["modo"]] if args.get("modo") else now["mode"]
        # The unit remembers a temperature and a humidity for each mode.
        same = mode == now["mode"]
        degrees = now["stemp"] if same else now.get(f"dt{mode}", now["stemp"])
        if args.get("gradi") is not None:
            if not 10 <= float(args["gradi"]) <= 32:
                raise Refused("da 10 a 32 gradi")
            if mode in ("2", "6"):
                raise Refused("in deumidifica e ventola i gradi non si scelgono")
            degrees = f"{round(float(args['gradi']) * 2) / 2:.1f}"
        self._daikin(host, "aircon/set_control_info",
                     pow={None: now["pow"], True: "1", False: "0"}[args.get("acceso")], mode=mode, stemp=degrees,
                     shum=now["shum"] if same else now.get(f"dh{mode}", "0"), f_rate=now["f_rate"], f_dir=now["f_dir"])
        return {"adesso": self._unit(host)[0]}

    # --- a scene, from the subtitles

    def scene(self, args):
        film = fetch(f"{SERVER}/api/subtitles?" + urllib.parse.urlencode({"q": args["titolo"]}), timeout=90)
        if film.get("error"):
            raise Refused(film["error"])
        lines = cues(film["srt"])
        if len(lines) < 20:
            raise Refused(f"{film['title']} non ha sottotitoli leggibili")
        found = ask_claude(
            "Ti do i sottotitoli di un film con i tempi e la descrizione di una scena, arrivata da un riconoscimento "
            "vocale. Trova dove comincia la scena. Usa anche quello che sai della trama. I sottotitoli non dicono le "
            "azioni: deducile dalle battute prima e dopo, dai rumori tra parentesi e dai tratti senza parole. Rispondi "
            'solo con JSON: {"inizio": "h:mm:ss", "sicuro": true o false, "perche": "una frase breve", '
            '"alternativa": "h:mm:ss" o null}. Se la scena non c\'è: {"inizio": null, "perche": "..."}.',
            f"Film: {film['title']}\nScena: {args['scena']}\n\n" + "\n".join(lines), SCENE_MODEL, 60)
        if not found.get("inizio"):
            return {"trovata": False, "film": film["title"], "perche": found.get("perche")}
        h, m, s = (int(x) for x in found["inizio"].split(":"))
        start = max(0, h * 3600 + m * 60 + s - 3)
        if film.get("duration") and start > film["duration"]:
            raise Refused("il minuto trovato è oltre la fine del film")
        result = {"trovata": True, "film": film["title"], "minuto": clock(start), "sicuro": found.get("sicuro"),
                  "perche": found.get("perche"), "alternativa": found.get("alternativa"), "sulla_tv": False}
        if args.get("avvia"):
            self._play_at(film["id"], start)
            result["sulla_tv"] = True
        return result

    @staticmethod
    def _play_at(item, start):
        def playing():
            now = fetch(f"{SERVER}/api/tv").get("nowPlaying") or {}
            return now if now.get("id") == item else None
        if not playing():
            fetch(f"{SERVER}/api/play", {"itemId": item}, timeout=45)
        for _ in range(40):
            now = playing()
            if now and now.get("position"):
                break
            time.sleep(0.5)
        else:
            raise Refused("il film non è partito sulla TV")
        fetch(f"{SERVER}/api/seek", {"position": start})
        if now.get("paused"):
            fetch(f"{SERVER}/api/playback", {"action": "resume"})

    # --- the brief of a call that just ended

    @staticmethod
    def brief(words):
        found = ask_claude(
            "Riassumi una telefonata tra Davide e il suo assistente, per ritrovarla più tardi. Il microfono sente anche "
            "la TV: ignora le frasi che non c'entrano. Rispondi solo con JSON: {\"titolo\": \"da tre a sei parole\", "
            "\"riassunto\": \"una o due frasi: cosa ha chiesto, com'è finita, cosa resta in sospeso, con i nomi e i "
            "numeri che contano\"}.", words[-12000:], BRIEF_MODEL, 40)
        return {"title": str(found["titolo"])[:80], "summary": str(found["riassunto"])[:500]}

    def adopt(self, began, words):
        """The voice on a call keeps timers of its own, which end with the call. Takes over the
        ones still running. words: [[when, who, what]]."""
        lines = "\n".join(f"[{time.strftime('%H:%M:%S', time.localtime(at))}] "
                          f"{'Davide' if who == 'User' else 'Assistente'}: {said}" for at, who, said in words)
        found = ask_claude(
            "Leggi una telefonata tra Davide e il suo assistente. Elenca i timer e i promemoria a tempo che Davide ha "
            "chiesto, tranne quelli già suonati e quelli che Davide ha chiesto di annullare. L'assistente può dire che a "
            "chiamata chiusa il timer si ferma o non suona: ignoralo, vale lo stesso. Chiudere la chiamata non annulla "
            "niente. Conta solo un timer che l'assistente ha accettato (partito, impostato, fatto): il microfono sente "
            "anche la TV, e se l'assistente non l'ha preso per sé non è di Davide. Rispondi solo con JSON: "
            '{"timer": [{"detto": "HH:MM:SS della frase di Davide", "secondi": durata da quel momento, '
            '"nome": "per cosa, o vuoto"}]}. Se non ce ne sono: {"timer": []}.', lines[-8000:], BRIEF_MODEL, 40)
        taken = []
        for timer in found.get("timer") or []:
            said = datetime.combine(datetime.fromtimestamp(began), datetime.strptime(timer["detto"], "%H:%M:%S").time())
            if said.timestamp() < began - 60:
                said += timedelta(days=1)  # past midnight
            at = said.timestamp() + float(timer["secondi"])
            name = " ".join(str(timer.get("nome") or "").split())[:60]
            with self.lock:
                # Asked through the session, it is already here, or has just rung.
                known = [r["at"] for r in self.data["reminders"].values()] + self.rung
                if not 0 < float(timer["secondi"]) <= 86400 or at < time.time() - 60 or any(abs(at - k) < 45 for k in known):
                    continue
                taken.append(self._add({"at": at, "repeat": "mai", "timer": True, "name": name,
                                        "text": f"Il timer {name} è finito." if name else "Il timer è finito."}))
        return {"timer": taken}

    # --- what runs all the time

    def due(self, now):
        with self.lock:
            for number, reminder in list(self.data["reminders"].items()):
                if reminder["at"] > now:
                    continue
                self.rung = [*self.rung, reminder["at"]][-20:]
                late = now - reminder["at"] > 300  # the box was off
                self.say(reminder["text"] + (" Era per prima, scusa il ritardo." if late else ""), wait=False,
                         hours=0.25 if reminder["timer"] else 12)
                if again := next_time(reminder["at"], reminder["repeat"], now):
                    reminder["at"] = again
                else:
                    del self.data["reminders"][number]
                self._save()

    def alerts(self):
        firing = _firing()
        with self.lock:
            known = self.data["alerts"]
            if known is not None:  # the first look only learns what is already there
                for text in dict.fromkeys(t for f, t in firing.items() if f not in known):
                    if time.time() - self.spoken.get(text, 0) > 6 * 3600:
                        self.spoken[text] = time.time()
                        self.say(text)
            if known is None or set(known) != set(firing):
                self.data["alerts"] = list(firing)
                self._save()

    def _imports(self, app, port, include):
        if app not in self.keys:
            config = subprocess.run(["docker", "exec", app, "cat", "/config/config.xml"],
                                    capture_output=True, text=True, timeout=10).stdout
            self.keys[app] = re.search(r"<ApiKey>(\w+)<", config).group(1)
        rows = fetch(f"http://127.0.0.1:{port}/api/v3/history?pageSize=50&sortKey=date&sortDirection=descending"
                     f"&eventType=3&{include}=true", headers={"X-Api-Key": self.keys[app]})["records"]
        last = self.data["imports"].get(app)
        newest = max((r["date"] for r in rows), default="")
        if last is not None:
            for row in rows:
                if row["date"] > last:
                    title = (row.get("movie") or row.get("series") or {}).get("title") or row["sourceTitle"]
                    count = self.arrived.get((app, title), (0, 0))[0] + 1
                    self.arrived[app, title] = (count, time.time())
        if last is None or newest > last:
            with self.lock:
                self.data["imports"][app] = newest
                self._save()

    def downloads(self):
        for app, port, include in (("radarr", 7878, "includeMovie"), ("sonarr", 8989, "includeSeries")):
            self._imports(app, port, include)
        for (app, title), (count, at) in list(self.arrived.items()):
            if time.time() - at < 150:
                continue  # a season comes one episode at a time
            del self.arrived[app, title]
            if app == "radarr":
                self.say(f"È arrivato {title}.")
            else:
                self.say(f"È arrivato un episodio di {title}." if count == 1 else f"Sono arrivati {count} episodi di {title}.")

    def run(self):
        """Never returns. One thing failing must not stop the others."""
        looks = {self.alerts: [30, 0, False], self.downloads: [60, 0, False]}
        while True:
            now = time.time()
            self.due(now)
            for look, state in looks.items():
                if now - state[1] < state[0]:
                    continue
                state[1] = now
                try:
                    look()
                    state[2] = False
                except Exception as err:
                    if not state[2]:
                        print(f"{look.__name__} failed: {err!r}", flush=True)
                    state[2] = True
            time.sleep(1)
