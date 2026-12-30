# echo-control

Carries out what the hub's Echo page (`monitoring.davideghiotto.it/echo`) asks of the Echo Dot: the light ring's
patterns, volume, ring brightness, wake sound, do not disturb, the waits of a voice call, the quiet hours.

The hub runs in a container, holds no key to the Dot and has no way into the box. The two share one folder,
`~/ops/echo-control/io`, mounted in the hub as `/echo-control`:

| File | Written by | |
|---|---|---|
| `request-<id>.json` | hub | what to change; older than a minute is dropped |
| `result-<id>.json` | here | `{"ok", "message"}`, removed by the hub |
| `state.json` | here | what is in force, every 30 s and after each request |

What a request may touch, and its limits, are the tables at the top of `echo-control.py`. Nothing else gets through.

| Asked | Goes to |
|---|---|
| ring, volume, brightness, wake sound, do not disturb | the Dot's settings page, signed requests |
| waits and memory of a call | `~/.local/state/jarvis-line/settings.json`, read live by the line |
| quiet hours | `POST /settings` of jarvis-brain |

## Install

```sh
scp -r hosts/debian/echo-control homelab:/tmp/ && ssh homelab 'bash /tmp/echo-control/install.sh'
```

Before the hub's first deploy: Docker would create the shared folder as root. Then, once, **Connect** on the hub's
page and a press of the Dot's action button (the one with the dot) within a minute. That approves the key in
`~/.local/state/echo-control/key` (mode 600). To withdraw it: the Dot's page, among the approved browsers, "hub (mini PC)".

## Ring patterns

They are drawn in `apps/hub/server/src/echo/patterns.ts`, by the same function that animates the preview. Each is saved
on the Dot as a design whose name says what it is, like `hub spin ff8a00 2`: that is how the page reads it back. Designs
whose name starts with `hub ` and that no moment uses are deleted; the others were made by hand and are never touched.
The ring is dark for about a second while a new set is installed.

## Test

On the box, against `hassmic-host` (the Dot's software for a PC), in about 25 s. The real Dot is not touched.

```sh
python3 -B test_control.py
```

Logs: `journalctl --user -u echo-control -f`.
