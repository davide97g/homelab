#!/usr/bin/env python3
"""Claude Code's hooks for the call session (line.py starts it with them).

prompt: adds the time to every request, and the last calls to the first one of each call.
        The voice that answers knows nothing of earlier calls; it asks the session, which
        finds them here.
stop:   Claude finished something and nobody is on the line: the Echo Dot says it. During a
        call it is left in "unsaid" for line.py, in case the call ends before the voice tells it.
"""

import json
import re
import sys
import time

from line import STATE, brain, settings


def calls(now, how_many, minutes):
    found = []
    for path in sorted((STATE / "calls").glob("*.json"), reverse=True)[:how_many]:
        call = json.loads(path.read_text())
        if now - call["ended"] <= minutes * 60:
            found.append((path, call))
    return found


def brief(now):
    waits = settings()
    lines = []
    for path, call in calls(now, int(waits["history_calls"]), waits["history_minutes"]):
        ago = round((now - call["ended"]) / 60)
        lines.append(f"- {time.strftime('%H:%M', time.localtime(call['began']))}, finita {ago} min fa. "
                     f"{call['title']}. {call['summary']} (parola per parola: {path})")
    if not lines:
        return ""
    return ("\nChiamate recenti, dalla più nuova. Se la richiesta riprende una di queste, continua da lì senza "
            "richiedere quello che sai già; se i dettagli mancano, leggi il file:\n" + "\n".join(lines))


def on_prompt():
    now = time.time()
    text = time.strftime("[Adesso: %A %d/%m/%Y, %H:%M:%S]", time.localtime(now))
    live, briefed = STATE / "live", STATE / "briefed"
    call = live.read_text() if live.exists() else ""
    if not call or not briefed.exists() or briefed.read_text() != call:
        text += brief(now)
        briefed.write_text(call)
    morning = STATE / "morning"
    if morning.exists():  # said in this call by another voice: he may ask about it
        text += "\nIl briefing del mattino, già detto a voce a Davide: " + morning.read_text()
        morning.unlink()
    print(text)


def spoken(text):
    """What of a written answer can be read aloud."""
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = " ".join(re.sub(r"[*_`#>|]", "", text).split())
    if len(text) <= 500:
        return text
    cut = text[:500]
    return cut[:max(cut.rfind(". "), cut.rfind("? "), 200) + 1]


def on_stop(event):
    text = spoken(str(event.get("last_assistant_message") or ""))
    if not text or "[muto]" in text:
        return
    if (STATE / "live").exists():
        (STATE / "unsaid").write_text(text)
        return
    say(text)


def say(text):
    recent = calls(time.time(), 1, 30)  # still awake: do not keep it for the morning
    brain("/notices/add", {"text": text, "then": "call" if text.rstrip().endswith("?") else None, "wait": not recent})


if __name__ == "__main__":
    if sys.argv[1] == "prompt":
        on_prompt()
    else:
        on_stop(json.load(sys.stdin))
