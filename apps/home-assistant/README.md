# Home Assistant: the voice hub

Your own voice assistant, local except for the model: Claude, through
[jarvis-brain](CLAUDE-VOICE-AGENT.md).

Its page, with the state, the phrases and every link: `https://monitoring.davideghiotto.it/echo`.

"Hey Jarvis" on the Echo Dot opens a real Claude voice call
([`jarvis-line`](../tv/jarvis-line/)). The pipeline below is what the iPhone app uses, and the
Dot when the line is down:

```
"Hey Jarvis" ──▶ Echo Dot ──ESPHome──▶ Home Assistant ──▶ Parakeet (speech → text)
(echo-dot-assist)                         │
 HA iPhone app ──────────────────────────▶│──▶ JARVIS integration ──▶ jarvis-server :8787
                                          │                           (Claude + TV, Jellyfin,
                                          └──▶ Piper (text → speech)    homelab tools)
```

| Service | Where | What |
|---|---|---|
| `homeassistant` | host network, `:8123` | the Assist pipeline, satellites, integrations |
| `wyoming-stt` | `127.0.0.1:10300` | Parakeet TDT 0.6B v3 int8, Italian (0.3 s for a 5 s sentence) |
| `wyoming-tts` | `127.0.0.1:10200` | Piper `it_IT-paola-medium` |
| [`custom_components/jarvis`](custom_components/jarvis) | mounted read-only into `/config` | conversation agent: posts each turn and the 8 before it to jarvis-server `/api/converse` |

The satellite keeps listening after each reply, until you say goodbye or 10 minutes pass.

## Reaching it

LAN and the Mac over Tailscale: `http://debian.local:8123`. Not on the tunnel. Host networking
means UFW applies, so the LAN needs its rule once (the Echo fetches the spoken reply from 8123):

```sh
ssh -t homelab 'sudo ufw allow from 192.168.15.0/24 to any port 8123 proto tcp'
```

## Setup after the first deploy (once)

1. Open `http://debian.local:8123`, create the owner account, language **Italiano**.
2. Settings › Devices & services › Add integration:
   - **Wyoming Protocol**, host `127.0.0.1`, port `10300` (speech to text)
   - **Wyoming Protocol**, host `127.0.0.1`, port `10200` (text to speech)
   - **JARVIS**, URL `http://127.0.0.1:8787`
3. Settings › Voice assistants › Add assistant `Jarvis`: language Italiano, conversation agent
   JARVIS, speech to text `wyoming-stt`, text to speech `wyoming-tts` (voice paola). Make it
   the preferred one. Leave "prefer handling commands locally" off: every sentence goes to jarvis.
4. iPhone: Home Assistant app › Assist. On the Echo: see [the Echo Dot](#the-echo-dot).

## The Echo Dot

Echo Dot 3rd gen (2018, D9N29T, `donut`, MT8516) becomes an ESPHome voice satellite with
[echo-dot-assist](https://github.com/Gamer92000/echo-dot-assist). Bootrom unlock over USB on
test pads, Fire OS 6574.1 flashed, Alexa replaced by a small daemon. Wake word "Hey Jarvis", on the
device. Never set it up in the Alexa app: an OTA can close the unlock.

## Deploy

Push to `main`: `.github/workflows/home-assistant.yml` checks the compose and the integration,
then Dokploy deploys. Config lives in the `home-assistant_config` volume, in the nightly restic
snapshot with every other volume.
