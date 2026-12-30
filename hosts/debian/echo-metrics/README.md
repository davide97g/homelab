# echo-metrics

The Echo Dot's state, for the hub's page `monitoring.davideghiotto.it/echo`.

`echo-metrics.py` (user timer, every 30 s, no sudo) writes `~/ops/metrics/echo.prom`;
node-exporter's textfile collector reads it, Prometheus scrapes it, the hub asks Prometheus.
The hub cannot ask directly: the line and the brain listen on the box's loopback only.

| Metric | What |
|---|---|
| `homelab_echo_part_up{part}` | `dot`, `homeassistant`, `line`, `brain`, `stt`, `tts`: 1 when it answers |
| `homelab_echo_in_call` | 1 while a call is open |
| `homelab_echo_calls_today` | calls answered since midnight, from the line's journal (tests too) |
| `homelab_echo_last_call_ended_timestamp_seconds`, `homelab_echo_last_call_duration_seconds` | the last call with words in it |
| `homelab_echo_reminders` | timers and reminders waiting |
| `homelab_echo_setting{name}` | the settings in force, read through `jarvis-line`'s own `settings()` |
| `homelab_echo_checked_timestamp_seconds` | the last check; the hub distrusts anything older than 3 minutes |

Titles and words of the calls stay in `~/.local/state/jarvis-line/calls`: never put them here.
No alert is defined on these metrics.

Install or update, from the Mac. It does not touch the Dot's services:

```sh
scp -r hosts/debian/echo-metrics homelab:/tmp/ && ssh homelab 'bash /tmp/echo-metrics/install.sh'
```

If the Dot's address changes, set `ECHO_DOT_URL` in the service here and in the hub's environment.
