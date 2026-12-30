# JARVIS by voice: Claude on the mini PC

Say the wake word to the Echo Dot and talk to a Claude session (Opus 5.6) that lives on
the mini PC, knows the state of the homelab and can drive the TV.

Everything at hand, on one page: **`https://monitoring.davideghiotto.it/echo`** (state, what to
say, settings, links, what to do when it fails).

| Piece | Where | Its docs |
|---|---|---|
| Echo Dot 3 | `192.168.15.167`, settings at `:28931` | [README](README.md#the-echo-dot) |
| Home Assistant, Parakeet, Piper | `http://debian.local:8123` | [README](README.md) |
| The line: the Claude voice call | user service `jarvis-line` | [README](../tv/jarvis-line/README.md) |
| The brain: timers, alerts, climate | user service `jarvis-brain` | [README](../tv/jarvis-brain/README.md) |
| State for the hub's page | user timer `echo-metrics` | [README](../../hosts/debian/echo-metrics/README.md) |

On a call the path is Dot, Home Assistant (which only places the call), line, Claude. This is
the other path, the pipeline, used when the line is down or switched off:

```
Echo Dot (hassmic, ESPHome)      wake word, microphones, speaker
  └─ Home Assistant :8123        Parakeet (speech to text), Piper paola (text to speech)
       └─ custom_components/jarvis
            └─ jarvis-server :8787  POST /api/converse   adds the time and the live status
                 └─ jarvis-brain 127.0.0.1:18790         Claude Code, one process per conversation
                      └─ jarvis-server /mcp              the tools
```

## The brain

[`apps/tv/jarvis-brain`](../tv/jarvis-brain) is a systemd user service on the host, because
Claude Code and its sign-in live there. There is no API key: it uses the subscription, and
its limits.

- **A session per conversation.** Home Assistant's `conversation_id` picks the process, so
  "metti il secondo" knows what was listed before. Ten idle minutes end it.
- **The wake word starts a real Claude voice call** (`apps/tv/jarvis-line`): the same
  `/voice call` as in Claude Code, in a session on the mini PC that stays open between calls.
  The Dot drops in on "jarvis", a second Echo that is the Dot's own software built for the
  PC; `line.py` joins it to the call through PipeWire. `custom_components/jarvis/line.py`
  places the call. It ends on "chiudi la chiamata" or "spegniti", the Dot's button, or on its
  own when nobody talks and nothing is pending: 30 s after Claude last spoke or worked, 120 s
  if it asked something, at most 600 s while it works. A voice in the room (the TV too) adds
  30 s once. The three waits are in `~/.local/state/jarvis-line/settings.json` on the box,
  read live. By voice, word it as a job: "modifica le impostazioni della linea, metti
  l'attesa in ascolto a quaranta secondi"; said as a wish, the voice side answers it cannot. To go back to the pipeline below: `touch ~/.local/state/jarvis-line/off`.
  Needs UDP 28930 and 28932 from the LAN, and one pairing: `systemctl --user kill
  --kill-whom=main -s USR1 jarvis-line`, then hold both volume buttons on the Dot for 2 seconds.

- **It remembers the last calls.** Each call leaves a title, a summary and its words in
  `~/.local/state/jarvis-line/calls`. The first request of the next call reaches Claude with
  the last 5 of the last 60 minutes (`history_calls`, `history_minutes` in `settings.json`),
  through `jarvis-line/hook.py`. The voice on the call knows nothing by itself: it asks the
  session, so "tornando a quella cosa di prima" takes a few seconds more.
- **The first call of the morning opens with a briefing** (05:00 to 12:00, once a day): date,
  weather, today's reminders, what came in overnight, the state of the server, the shopping
  list. It waits for the room to be quiet; who asks something first is answered first. "Basta"
  cuts it short. A source that does not answer is left out. The hours are `morning` in the
  brain's `home.json`; the text is `Home.morning` in `home.py`.
- **It calls back.** What Claude finishes after a call is over is said on the Dot; if it ends
  in a question ("Lo pubblico?") the Dot opens a call. The news is spoken into the voice's
  microphone, marked as automatic and without the question itself: speech recognition loses
  question marks, and "lo pubblico" would pass for a yes.
- **Code by voice.** The session clones the repositories of `davide97g` with `gh`, gives each
  job to a subagent in its own worktree, and pushes to the default branch only after a yes.
  The rules are in `apps/tv/jarvis-line/CLAUDE.md`. `gh` must be signed in on the box.
- Claude must be started by the service, not from an SSH shell: there it cannot tell whether
  the computer is locked and refuses what is asked by voice. After `tmux kill-session -t
  jarvis-line`, `systemctl --user restart jarvis-line`.

Both ways of talking share `apps/tv/jarvis-brain/home.py` (`/mcp/home`):

- **Timers, reminders** and the **shopping list**, which is Home Assistant's own
  (`custom_components/jarvis/api.py` opens only the to-do services, only to this box). The
  voice on a call has a timer of its own that ends with the call, and says so; when the call
  closes, the ones still running are taken over here and do ring.
- **Speaking first**: Alertmanager's alerts, in Italian (`ALERTS`; Telegram still gets them
  all), and what Radarr and Sonarr import. Held from 23:00 to 08:00, dropped after a day.
- **Scenes**: `trova_scena` reads a film's subtitles from Jellyfin and asks Sonnet for the
  minute, 5 to 8 s; up to a minute the first time for a very large file.
- **Climate**: the Daikin units' local API. Addresses are in `settings.climate_hosts` of
  `~/.local/state/jarvis-brain/home.json`. The plug that feeds the homelab is not a tool, on
  purpose.

What follows is the pipeline, used when the line is down:

- **Like a phone call.** After the wake word the microphone stays open until Davide says
  goodbye (`[fine]` in Claude's answer) or 10 minutes pass without a word for JARVIS. Home
  Assistant ends a run after 15 s of silence; `custom_components/jarvis/call.py` opens it
  again, with the wake sound off for the length of the call. What the TV says meanwhile is
  transcribed and sent to Claude too, which answers `[ignora]`: nothing is spoken.
- **Jobs.** Anything longer than a tool call (write code, create a project, fix something on
  the server) goes to a second Claude Code in the background (`jarvis-brain/jobs.py`), with
  the full reach of the box's user, in auto mode. Starting and publishing each need a yes in
  a later sentence, checked in code; until published, its git cannot push. Existing
  repositories get a branch and a folder of their own under `~/projects/.jarvis`. When a job
  ends, Home Assistant says so on the speaker (`notices.py`) and listens for the answer.
- **Five direct tools:** `play_media`, `search_media`, `control_playback`,
  `tv_key`, `homelab_status`. Claude Code's own tools (shell, files, web) are off
  (`--tools ""`) and user settings are not loaded. Anyone in the room, or the TV itself, can
  say the wake word: decide on purpose before adding a tool that changes something.
- **Speed**, measured 2026-12-29: about 1.1 s for a plain answer, 2.3 s with one tool call.
- Knobs, as environment variables: `BRAIN_MODEL`, `BRAIN_EFFORT` (default `low`).

Deploy it with `apps/tv/jarvis-brain/install.sh` from the Mac; it is not part of push to
deploy. Logs: `journalctl --user -u jarvis-brain -f`.

A new tool is an entry in `TOOLS` in `apps/tv/jarvis-server/src/mcp.js` and a function in
`HANDLERS` in `src/index.js`. Restart the brain after deploying it.

A change to `custom_components/jarvis` needs `docker restart homeassistant` after the deploy:
Dokploy replaces the checkout, and the running container keeps the old mount, now empty.

## Wake word

In use: **microWakeWord, "Hey Jarvis"**, since 2026-12-30 as the official plugin (it replaced the
built-in engine, which a later release removes). Threshold 0.97 over 5 steps, the model's default.

| Engine (the Dot's settings page, Wake word › Engine) | "Jarvis"? | Trade-off |
|---|---|---|
| Amazon's (default) | no: Alexa, Echo, Computer, Amazon, Ziggy | hears best |
| microWakeWord, plugin | "Hey Jarvis" | on the Dot; trained on English accents |
| Home Assistant's | any openWakeWord model | needs `wyoming-openwakeword`; the microphone streams to HA all the time |

Measured on 2026-12-30, with 81 synthetic clips of Italian voices (clean, far, over a film) and 14 h of film sound:

| Engine and threshold | Italian voices heard | False wakes in 14 h |
|---|---|---|
| microWakeWord 0.97 | 7% | 0 |
| microWakeWord 0.80 | 10% | 10 |
| microWakeWord 0.50 | 15% | 23 |
| openWakeWord `hey_jarvis` 0.5 | 18% | 4 |
| openWakeWord `hey_jarvis` 0.2 | 45% | 54 |

US English voices score 0.99 on the first one, so the accent is the limit and the threshold is not worth touching.
Synthetic voices are harsher than a real one; the way out is a model trained on Italian voices.

## Not there

- Voice notes to `/api/ask` still go to OpenAI for the transcript, and that key is revoked.
  Text works.
- Music on the Dot needs Music Assistant. The ring does not follow the music.
