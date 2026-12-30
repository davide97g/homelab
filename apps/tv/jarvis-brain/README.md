# The brain

A user service on the mini PC, on `127.0.0.1:18790` only. Three jobs:

1. **What outlives a call** (`home.py`): timers, reminders, the shopping list, the air
   conditioners, scenes in films, alerts and finished downloads said aloud. The voice call uses
   it too.
2. **The simpler assistant** (`brain.py`, `jobs.py`): a Claude Code process per conversation, for
   the Home Assistant app and for the Dot when [the line](../jarvis-line/) is down.
3. **Why an alert fired** (`diagnose.py`): a Claude reads metrics, logs and container state, then
   says the likely cause and a fix on Telegram. It has no shell and changes nothing: logs carry
   text from strangers. Each kind of alert at most once in 12 hours, 8 a day in all; at night only
   critical ones. What it said is in `~/.local/state/jarvis-brain/diagnoses.json`.

How it behaves is in [CLAUDE-VOICE-AGENT.md](../../home-assistant/CLAUDE-VOICE-AGENT.md).

| Endpoint | Who calls it |
|---|---|
| `POST /ask` | jarvis-server, one turn of the simpler assistant |
| `POST /mcp/home` | both ways of talking: the tools of `home.py` |
| `GET /notices`, `POST /notices/told`, `/notices/add` | Home Assistant and the line: what is to be said aloud |
| `POST /mcp/diagnose` | the lookups `diagnose.py` gives its Claude, all read-only |
| `POST /brief` | the line: a title and a summary for a finished call |
| `POST /timers` | the line: takes over timers still running when a call ends |
| `POST /morning`, `/morning/told` | the line: the briefing for the first call of the morning |
| `POST /settings` | `echo-control`, for the hub's page: the quiet hours |
| `GET /healthz` | `echo-metrics` and `install.sh` |

State and settings are in `~/.local/state/jarvis-brain/home.json`: `night` (when it does not speak
first, `["23:00", "08:00"]`), `morning` (when the first call opens with the briefing,
`["05:00", "12:00"]`) and `climate_hosts` (addresses of the Daikin units).

```sh
./install.sh                                  # from the Mac, to skip the 5 minute wait after a push
python3 -m unittest                           # the tests
journalctl --user -u jarvis-brain -f          # on the box
```

There is no API key: it uses the Claude sign-in on the box, and its limits. What is said for
each alert is in `ALERTS` in `home.py`: `None` keeps it on Telegram only, and an alert that is
not listed gets a generic sentence.
