# The line: "Hey Jarvis" is a Claude voice call

A user service on the mini PC. When the Echo Dot hears the wake word, Home Assistant makes it
drop in on "jarvis", a second Echo that exists only as software on the box; this service answers
and joins the two ends to `/voice call` in a Claude Code session that stays open between calls.

```
Echo Dot ──drop in──▶ hassmic-host ("jarvis") ──pipes──▶ PipeWire ──▶ Claude Code, /voice call
   ▲                                                                   tmux session jarvis-line
   └────────────────────────── Claude's voice ◀────────────────────────┘
```

What it does for you, and why, is in
[CLAUDE-VOICE-AGENT.md](../../home-assistant/CLAUDE-VOICE-AGENT.md). This page is for working on it.

| File | What |
|---|---|
| `line.py` | answers, carries the sound, decides when to hang up, remembers calls, passes on news and timers |
| `hook.py` | the session's hooks: gives it the time and the brief of the last calls; says aloud what finishes after a call |
| `CLAUDE.md` | the rules of the voice session, installed as `~/ops/jarvis-call/CLAUDE.md` |
| `build.sh` | builds `hassmic-host` from `~/echo-dot-assist` on the box |
| `test_line.py` | `python3 -m unittest test_line` |

## Settings

`~/.local/state/jarvis-line/settings.json` on the box, read live. What is missing or makes no
sense keeps its default.

| Name | Default | |
|---|---|---|
| `quiet_seconds` | 30 | silence before hanging up, with nothing pending |
| `question_seconds` | 120 | the same, after a question from Claude |
| `work_seconds` | 600 | the most it waits while Claude works |
| `history_calls` | 5 | earlier calls Claude is told about |
| `history_minutes` | 60 | how far back they go |

## Operating it

```sh
./install.sh                                  # from the Mac, to skip the wait after a push; ends a call
journalctl --user -u jarvis-line -f           # on the box
touch ~/.local/state/jarvis-line/off          # no voice calls: back to the simpler assistant
tmux attach -t jarvis-line                    # look at the session; leave with ctrl-b d
```

A clean restart of the session too. Claude must be started by the service: started from an SSH
shell it cannot tell whether the computer is locked, and refuses what is asked by voice.

```sh
tmux kill-session -t jarvis-line; sleep 1; systemctl --user restart jarvis-line
```

Pairing with a new Dot, once: `systemctl --user kill --kill-whom=main -s USR1 jarvis-line`, then
hold both volume buttons on the Dot for 2 seconds. It needs UDP 28930 and 28932 from the LAN.
`GET 127.0.0.1:18792/ready` answers 200 when a call can be placed.

## Good to know

- The voice on the call is a separate model. It knows neither the session nor earlier calls, and
  asks the session for everything. The only way to tell it something is to say it into its
  microphone, which is how news reaches it.
- Never put the session's question in that news: speech recognition drops question marks, and
  "Lo pubblico?" becomes "Lo pubblico.", a yes nobody gave.
- The TV is transcribed as if it were Davide. Only Claude speaking or working restarts the wait.
