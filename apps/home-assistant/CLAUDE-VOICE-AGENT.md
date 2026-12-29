# JARVIS by voice: Claude on the mini PC

Say the wake word to the Echo Dot and talk to a Claude session (Opus 5.6) that lives on
the mini PC, knows the state of the homelab and can drive the TV.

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

| Engine (the Dot's settings page, Wake word › Engine) | "Jarvis"? | Trade-off |
|---|---|---|
| Amazon's (default) | no: Alexa, Echo, Computer, Amazon, Ziggy | hears best |
| microWakeWord, built in | "Hey Jarvis" | on the Dot; deprecated, hears much worse |
| Home Assistant's | any openWakeWord model | needs `wyoming-openwakeword`; the microphone streams to HA all the time |

## Not there

- Voice notes to `/api/ask` still go to OpenAI for the transcript, and that key is revoked.
  Text works.
- Music on the Dot needs Music Assistant. The ring does not follow the music.
