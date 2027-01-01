# JARVIS on the TV

A launcher on the living-room TV that answers questions about this homelab out loud,
and pulses the set's own Ambilight while it speaks.

```
 iPhone  ──HTTPS──▶  Cloudflare Access ──tunnel──▶  mini PC :8787
 hold to talk                                        jarvis-server
                                                      │   │
                                            OpenAI ◀──┘   │ WebSocket (LAN)
                                          STT + chat      ▼
                                                    Philips 65PUS8505
                                                    jarvis-tv launcher
                                                    TTS + Ambilight
```

The pieces:

- [`jarvis-tv/`](jarvis-tv/) — the Android TV launcher. Kotlin, plain Views, ~3.5 MB.
- [`jarvis-server/`](jarvis-server/) — Node on the mini PC. Serves the phone webapp,
  transcribes, asks OpenAI, pushes the answer to the TV.
- [`jarvis-line/`](jarvis-line/) and [`jarvis-brain/`](jarvis-brain/) — the voice on the Echo Dot:
  the Claude call, and what it keeps in mind between calls. Services on the mini PC.
- [`jarvis-ios/`](jarvis-ios/) — Telecomando, the iPhone remote. SwiftUI, home Wi-Fi only.
- [`tv-preview/`](tv-preview/) — the home screen mocked in a browser at the TV's real
  1920×1080 surface, so design changes are judged without a build + install round trip.

## The TV

Philips **65PUS8505/12**, board TPM191E, at `192.168.15.106`.

| | |
|---|---|
| SoC | MediaTek **MT5887**, 4× Cortex-A53, 2 GB RAM |
| OS | **Android 12** (SDK 31), build `STT2.230526.001`, patch 2025-11-01 |
| Philips firmware | `TPM191E_R.211.000.103.000` — the Android 12 branch, Dec 2025 |
| ABI | **armeabi-v7a** — 32-bit userspace on a 64-bit kernel |
| Panel | 3840×2160, Android surface forced to 1920×1080 |
| Ambilight | 3-sided: left 4, top 9, right 4, bottom 0 |

### There is no root, and there will not be

`ro.boot.vbmeta.device_state=locked`, `verifiedbootstate=green`, verity enforcing,
`ro.secure=1`, `ro.debuggable=0`, and `oem_unlock_allowed` is unset — the toggle is
not exposed in Developer options at all. The shell user cannot read
`/dev/block/by-name/boot_b`, so there is no image to patch. A/B OTA covers `uboot`,
`uboot_env`, `tzbp` and `vbmeta`, so the bootloader is vendor-signed and updated.

The one public attempt on this board (Magisk issue #8160) never got `su` to appear
even on Android 9 and 11, and tripped over the same 32-bit ABI. Nothing has been
published for the 211.x branch. This is a closed device; everything below works
*without* root and is fully reversible.

### The parts that are wide open

**Ambilight needs no credentials.** JointSpace on **port 1925 (plain HTTP)** accepts
writes under `/6/ambilight` unauthenticated, including from the TV to itself on
`127.0.0.1`. Port 1926 (HTTPS) does require digest pairing, but nothing we need lives
only there.

```sh
TV=192.168.15.106
curl -X POST -d '{"current":"manual"}'        http://$TV:1925/6/ambilight/mode
curl -X POST -d '{"r":0,"g":90,"b":255}'      http://$TV:1925/6/ambilight/cached
curl -X POST -d '{"current":"internal"}'      http://$TV:1925/6/ambilight/mode   # give it back
```

`/6/system` is readable too, but its interesting fields are encrypted. They are
AES-128-CBC, IV = the first 16 bytes, key = the first 16 bytes of the base64-decoded
`AUTH_SHARED_KEY` that ships in every Philips client library:

```sh
curl -s http://$TV:1925/6/system   # model, serial, softwareversion, deviceid
```

### ADB

Developer options → USB debugging + network debugging. **This resets on reboot**, so
after a power cycle it has to be re-enabled by hand before anything here can be
installed.

```sh
adb connect 192.168.15.106:5555      # then accept the RSA prompt on the TV
```

Three things that cost an evening on 2026-10-08, re-enabling it after a reboot:

- **The network-debugging switch is not listed until USB debugging is on.** Turn on *Debug USB*
  first and it appears below it. It is plain ADB on port 5555 — not Android 11's "Debug
  wireless" with pairing codes. `nc -vz -G2 192.168.15.106 5555` says when it took.
- **When JARVIS cannot open Settings, JointSpace can**, from any LAN machine (grep the creds
  out of `.env` rather than sourcing it — one value there has an unquoted space):

  ```sh
  eval "$(grep -E '^JOINTSPACE_(ID|KEY)=' .env)"
  curl -k --digest -u "$JOINTSPACE_ID:$JOINTSPACE_KEY" -X POST -H 'Content-Type: application/json' \
    -d '{"intent":{"action":"android.settings.SETTINGS","component":{"packageName":"com.android.tv.settings","className":"com.android.tv.settings.MainSettings"}}}' \
    https://192.168.15.106:1926/6/activities/launch
  ```
- **`No route to host` while `nc` succeeds is the Mac, not the TV.** An app without macOS
  Local Network permission (Orca, here) gets that for every LAN address, and the adb *server*
  it starts keeps failing for every later `adb` client too. `adb kill-server` from Terminal.app,
  then connect again.

## Debloat

`scripts/debloat.sh` disables what [`scripts/debloat.txt`](scripts/debloat.txt) lists —
the Google TV feed and its ads, Google's own media apps, telemetry, Philips' shop demo
and tutorials — with `pm disable-user --user 0`: no root, nothing uninstalled. What it
disabled is recorded in `scripts/.debloated.txt` (git-ignored) so `--restore` undoes
exactly that and nothing else.

```sh
scripts/debloat.sh --inventory   # every package + state → scripts/.inventory.txt
scripts/debloat.sh               # dry run
scripts/debloat.sh --apply
scripts/debloat.sh --restore
```

Never list `org.droidtv.*` by wildcard: JointSpace, Ambilight, EasyLink, the inputs and
the tuner live under that prefix. The Philips names in the list were not yet checked
against this set's inventory when it was written (2026-11-13).

## Building and installing the launcher

One script does everything: build, connect over ADB, install.

```sh
scripts/deploy-tv.sh              # build + install, then launch
scripts/deploy-tv.sh --launcher   # also set JARVIS as the HOME launcher
scripts/deploy-tv.sh --restore    # put the stock Google launcher back
scripts/deploy-tv.sh --no-build   # install the last-built APK, skip the build
```

Override the TV address with `TV=192.168.1.50 scripts/deploy-tv.sh`. First time only,
you need JDK 17 and the Android SDK, which are not on the Mac by default:

```sh
brew install openjdk@17
sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools"
```

The APK is signed with the debug key on purpose — it is sideloaded onto one TV and
never published.

### It is the launcher

`scripts/deploy-tv.sh --launcher` makes JARVIS the home screen. Google TV pins the HOME
role to its own launcher, so `set-home-activity` alone does not stick; the one method
that works is **disabling the stock launcher** (`pm disable-user`). A disabled app
cannot re-enable itself, so the escape hatch is built into JARVIS instead of relying on
a computer:

**Gear (top-right of the home screen, or the remote's MENU key) → Ripristina launcher
Google.** That opens the stock launcher's app-details page, where a disabled system app
shows an **Attiva** button — one press and Google is back, no computer needed. The same
thing from a terminal is `scripts/deploy-tv.sh --restore`.

Verified round trip: enabling the stock launcher restores it as HOME; disabling it
returns HOME to JARVIS.

### Settings, without rebuilding

```sh
adb shell am start -n it.davideghiotto.jarvistv/.HomeActivity \
    -e server_host debian.fritz.box --ei server_port 8787 --ez ambilight true
```

`server_host` defaults to **`debian.fritz.box`** — the name the Fritz!Box keeps
pointed at the mini PC, so it survives the DHCP lease moving, which has broken
IP-based configs here before. Set it to `mdns` to discover `_jarvis._tcp` instead,
but do not rely on that: `NsdManager` on this set finds the service and then never
fires the resolve callback.

An empty `-e server_host ""` does **not** clear a stored value; use `pm clear`.

## The server

**Push to `main`** — see [Deploying](../../README.md#deploying). Dokploy's `jarvis-server` app
(`jarvis-server-b7bwor`) builds it from `apps/tv/jarvis-server`, with its
`.env` from the Dokploy Environment tab. The launcher APK is not deployed that way: it installs
over ADB on the LAN with `scripts/deploy-tv.sh`.

The answers come from [`jarvis-brain`](jarvis-brain), Claude Code on the host at
`127.0.0.1:18790`, which calls back into `/mcp` for its tools: see
[the voice agent](../home-assistant/CLAUDE-VOICE-AGENT.md). `OPENAI_API_KEY` in `.env` is only
for transcribing audio sent to `/api/ask`. The compose file uses `network_mode: host` because the mDNS advert has to reach the LAN and the service
probes have to see the host's own ports, and mounts `/proc` read-only as `/host/proc`
for the CPU, memory and uptime figures.

Service health is a **TCP connect per port**, not the Docker API: the box runs Dokploy
services, plain compose projects in `~/mediarr`, and `cloudflared` as a systemd unit,
and a port probe treats all three alike without mounting a socket into the container.

| route | what it does |
|---|---|
| `GET /` | the phone webapp |
| `POST /api/ask` | `audio` file or `text` field → transcript + answer, pushed to the TV |
| `POST /api/converse` | one turn from Home Assistant → the answer; nothing goes to the TV |
| `POST /mcp` | the tools for `jarvis-brain`, loopback only |
| `GET /api/status` | the same snapshot the TV gets |
| `GET /healthz` | for the container healthcheck |
| `POST /api/key` | send one allowlisted JointSpace key (D-pad, volume, playback) |
| `POST /api/playback` `/api/seek` `/api/play` `/api/search` `/api/launch` | phone TV controls |
| `GET/POST /api/sites`, `PUT/DELETE /api/sites/:id`, `POST /api/sites/:id/move` | the web apps list, edited from the phone's **Siti** tab |
| `POST /api/sites/:id/open` | open that site on the TV now |
| `GET /api/sites/:id/icon` | the site's own icon (apple-touch-icon, else the largest raster favicon) |
| `WS /ws` | TV clients; receives `status`, `sites`, `transcript`, `say`, `launch`, `open_url` |

## Web apps

Sites opened full screen from the dock, like Safari's "Add to Dock" on a Mac. Add,
rename, reorder or re-point them from the **Siti** tab on the phone page; every change
is pushed to the TV over the socket and the dock updates in place. The list lives in
`sites.json` on the pinned `jarvis_jarvis-data` volume; the TV keeps the last copy it
received, so the icons stay even while the mini PC is unreachable.

`WebAppActivity` is the system WebView (Chrome's engine) with no browser chrome. The
remote drives a pointer: arrows move it (accelerating), pushing an edge scrolls what
is under it, OK taps, BACK goes back then out, MENU hands the arrows to the page for
sites that already work with a D-pad, play/pause toggles the page's video. Logins
persist. Google sign-in does not work in any embedded WebView, by Google's design.

**The TV reaches the server on the LAN at `debian.fritz.box:8787`.** `jarvis-server`
uses host networking, so that port meets UFW's `INPUT` rules, not the Docker
`DOCKER-USER` allowlist; it needs its own rule:

```sh
sudo ufw allow from 192.168.15.0/24 to any port 8787 proto tcp comment 'jarvis-server: the TV on the LAN'
```

## The phone

**https://jarvis.davideghiotto.it** — behind Cloudflare Access, allowing
`ghiotto.davidenko@gmail.com`, 720 h sessions so the button stays one tap away.

HTTPS is not a nicety here: **iOS Safari will not expose a microphone on a plain-HTTP
origin**, with no override. The LAN address gives you the page but never the mic, so
the tunnel is the only route that works from a phone.

Set up 2026-09-16: an ingress rule on the `homelab` tunnel → `http://localhost:8787`,
a proxied CNAME, and an Access app mirroring the grafana one.

## Jellyfin: asking for a film and getting one

> *"ok fai partire jellyfin con harry potter"*
> — "È partito Harry Potter e la Pietra Filosofale. Buona visione!" *(and it is playing)*

The model has tools, not just a system prompt: `play_media`, `search_media` and
`control_playback` (pause / resume / stop / next / previous). It calls them for real
and then confirms what happened, rather than telling you to go and press play.

### There are two Jellyfin servers, and only one of them matters

| | mini PC | **NAS** |
|---|---|---|
| where | `streaming.davideghiotto.it` → `:8096` | `jellyfin.davideghiotto.it` → NAS `:8899` |
| libraries | Movies, Shows | Movies, **Shared Movies** |
| version | 10.11.11 | **12.1.0** |
| the TV is signed into it | no | **yes**, as the `root` user |

The TV has never been signed into the mini PC's Jellyfin, so **JARVIS drives the NAS
one**. The box reaches it over Tailscale at `${NAS_TAILNET_IP}:8899`; the Mac has no route
there at all, so anything testing this has to run on the box.

**Jellyfin 12 rejects `X-Emby-Token` with a bare 401.** The only header it accepts is:

```sh
curl -H 'Authorization: MediaBrowser Token="$JELLYFIN_NAS_TOKEN"' \
     http://${NAS_TAILNET_IP}:8899/Sessions
```

The mini PC's 10.11 takes either, so the `MediaBrowser` form is what the code uses
everywhere.

### How playback actually starts

Nothing is deep-linked into the Jellyfin app — it declares `ACTION_VIEW` but no URI
scheme, so there is no intent that says "play this item". Instead the app registers a
**remote-controllable session** on the server, and the server drives it:

```
POST /Sessions/{sessionId}/Playing?playCommand=PlayNow&itemIds={itemId}
```

The session is matched by `DeviceName` (`TV Davide`), never by a stored id — the id
changes every time the app restarts.

When the app is closed there is no session to control, so the server first pushes a
`{"type":"launch","package":"org.jellyfin.androidtv"}` frame down the WebSocket, the
launcher starts the app, and the server polls for up to 25 s until the session appears.
Cold path measured end to end: **5.5 s** from question to picture.

## The phone as a real remote (JointSpace)

Volume, a D-pad, Home/Back and playback keys, all from the phone. None of these are on
the plain-HTTP port 1925 — they live behind **JointSpace pairing on the HTTPS port
1926**, which was done once on 2026-09-16.

### Pairing (already done; here for when the key is lost)

1. `POST https://TV:1926/6/pair/request` with a device block → the TV shows a 4-digit PIN,
   and the response carries an `auth_key` and `timestamp` (60 s window).
2. Sign `str(timestamp) + pin` with HMAC-SHA256 under the shared Philips secret (the same
   one that decrypts `/system`, base64-decoded), and `POST /6/pair/grant`.
3. Store the device `id` and `auth_key`. Every later call uses **HTTP digest auth**,
   username = id, password = auth_key, over the self-signed HTTPS.

Credentials are in `homelab/.env` as `JOINTSPACE_ID` / `JOINTSPACE_KEY`.

```sh
curl -sk --digest -u "$JOINTSPACE_ID:$JOINTSPACE_KEY" \
     -X POST -H 'Content-Type: application/json' -d '{"key":"VolumeUp"}' \
     https://192.168.15.106:1926/6/input/key
```

Node has no digest-over-TLS client, so `src/jointspace.js` does the two-step challenge
by hand and reuses one keep-alive socket — the TV's TLS handshake is slow and drops a
fresh connection per key press.

### Volume goes to the Bose, over ARC

The set's own audio is muted — sound goes to a **Bose Soundbar 500** over HDMI-ARC.
`VolumeUp`/`VolumeDown`/`Mute` sent to the TV are relayed to the soundbar over CEC,
exactly as the TV remote does it. A level set directly (`audio/volume`) stays in the TV.

The soundbar (`192.168.15.101`) also takes commands itself, on the websocket the Bose app uses
(8082): exact volume, mute, power, input, dialogue mode, bass.
[`soundbar.js`](jarvis-server/src/soundbar.js) speaks it. Every message needs a token from Bose's
cloud, so somebody signs in once from Telecomando (Audio e luci, Accedi a Bose, Google works);
the tokens stay in `bose.json` on the jarvis-data volume and renew themselves. Until then the
app's volume falls back to the TV's keys.

### Auto power-on with the TV — not code

The soundbar waking and switching to the TV source when the TV turns on is a **CEC /
Philips EasyLink** handshake, not something reachable here: Android reports
`mIsCecAvailable: false` because Philips runs CEC on its Linux side. Fix it in the
menus — TV EasyLink + ARC + auto-power on, and HDMI-CEC / TV-wake in the Bose Music app.

## The home screen

Two screens on one reel, `↓` and `↑` between them. The design is drawn first in
[`tv-preview/`](tv-preview/) and then ported; every measurement is a value from that
1920x1080 preview, halved, because the panel runs at 320 dpi and one preview pixel is
half a dp (`Ui.px`).

| | |
|---|---|
| **apps** | the "studio" home — [`tv-preview/studio.html`](tv-preview/studio.html) |
| **JARVIS** | the orb, alone on the screen |

**Studio.** The hour and a plain menu (Home · JARVIS · Impostazioni, `▲` to
reach it) along the top; the focused app's name centred; the apps on the outside of a
drum (`CylinderLayout`), the front card largest and every step out smaller and turned
away, wrapping all the way round; one line of copy and the action under it.

**Only the favourites on the drum**: Prime Video, Spotify, Cassette, Jellyfin, Cinema
(`Apps.FAVOURITES`, the ones installed), then a **+ Tutte le app** card. OK on it opens
every app on the set behind them and focuses the first new one; the last card becomes
**− Solo preferite**, and BACK folds it too. The homelab status screen is gone from the
TV; the server still sends its `status` snapshot and the launcher ignores it. Type is
Sora, bundled in `res/font` (OFL). The pre-studio design is still `tv-preview/index.html`.

**Covers are only what the set can honestly get.** Android TV apps ship a banner — a
logo on a colour — never artwork, so a card and the panel behind it show a cover only
when there is one:

- **Jellyfin**: the film the TV is part way through. The TV has **no route to that
  Jellyfin** — it is on the NAS, reached over Tailscale from the mini PC — so the server
  reads `/Users/{id}/Items/Resume` and the still comes back through `GET /api/image/:id`.
- **Whatever is playing** (Spotify's album art, YouTube's thumbnail): its media session.
  Reading other apps' sessions needs an enabled notification listener, so the APK
  carries an empty `MediaListener`; `deploy-tv.sh` allows it with
  `cmd notification allow_listener`. Without it the cards fall back quietly.
- **Everything else**: the banner's dominant colour (`Ui.dominantColour`) falling to
  near-black, with the app's initial set large. Google's "Watch Next" rows are not an
  option: reading them needs `ACCESS_ALL_EPG_DATA`, which is signature|privileged.

**Screensaver.** `MeadowDream` (a `DreamService` in the same APK): a painting, the hour,
the date, a 40 s push in and back. `deploy-tv.sh` selects it via
`settings put secure screensaver_components`. The painting is **git-ignored** — it is
duna.com's hero art with the text inpainted out, fine on our TV, not ours to publish —
in `jarvis-tv/app/src/private/assets/` (and `tv-preview/assets/private/`). A fresh clone
builds without it and the dream draws plain cream.

**Opening an app** is one move: the front card grows into the frame carrying its own
cover, and a sweep runs round the whole frame over the app's icon and an indeterminate
bar while the activity starts. A cold start here is 300–900 ms, so that animation *is*
the loading state.

**The orb** is `OrbView`: one closed curve, `r(θ) = R · (1 + Σ aₖ·sin(fₖθ + drift))` over
four coprime harmonics, sampled 96 times and joined through the midpoints with
`Path.quadTo`, filled with two `RadialGradient`s. It carries five states — idle,
listening, thinking, speaking, error — each lerping over ~600 ms into the next, and the
set's Ambilight takes its colour, so the wall goes violet while it thinks. It is
modelled on [desertcache/samantha-ui](https://github.com/desertcache/samantha-ui) but
ports none of it: that orb is a Three.js sphere displaced by simplex noise in a vertex
shader, and **`RuntimeShader` (AGSL) needs API 33 while this set is Android 12** — with
2 GB of RAM and four A53s, a WebGL canvas in a WebView was not a bet worth making for
the screen the assistant lives on. The canvas loop runs only while its screen is showing.

### Four things this cost, which the next change will cost again

- **Gradle's file watching lies on this machine.** It reported every task UP-TO-DATE
  against edited sources and shipped the previous APK three times in a row.
  `deploy-tv.sh` now passes `-Dorg.gradle.vfs.watch=false`; do not remove it.
- **A `RadialGradient` with radius 0 throws**, and a throw inside `onDraw` takes the
  whole launcher down — the TV falls back to live TV. Every radius here is
  `coerceAtLeast(1f)`, and the views return early before their first layout.
- **Views past the first screen are laid out below the reel's own bounds**, so both
  `ReelLayout` and the frame holding it set `clipChildren=false`. Without it the second
  and third screens draw and are thrown away, and the reel looks empty.
- **A view with a click listener is focusable by default on API 26+.** The gear took the
  initial focus and swallowed OK on the apps screen. Nothing in the tree is focusable
  now: every key is read by the activity and the picked card is the launcher's own state.

## The house page (`/tv/`)

A home screen the mini PC serves, at `http://192.168.15.126:8787/tv/`
([`jarvis-server/public/tv/`](jarvis-server/public/tv/), plain HTML, CSS and JS, no build). Five
channels: Film, Foto, Musica, Giochi, Casa. `▲ ▼` change channel, `◀ ▶` move inside it, OK opens,
the remote's digits 1 to 5 jump. Films come from `/api/showcase`, the house from `/api/status`.
The games are the ones that start with OK and play with the arrows, tried one by one.

Two ways in, one page:

- **On the TV**, as the "Casa" web app of the launcher (`WebAppActivity`). The page carries
  `<meta name="tv-input" content="dpad">`, which gives it the arrows instead of the pointer.
  An APK older than 2026-12-29 ignores it: press MENU once.
- **Over HDMI** the screen now shows OpenTV instead (repo `opentv`, `pc/`): a drop-in of `homelab-tv`
  sets `TV_URL` to localhost:8820. Remove `homelab-tv.service.d/opentv.conf` to get this page back.
  Chrome full screen on the mini PC: [`hdmi/`](hdmi/), user service `homelab-tv`,
  enabled at login. `hdmi/install.sh` copies it. The box has no CEC device, so the TV's remote does not
  reach it by itself: the launcher's "Mini PC" tile (`HdmiActivity`) shows the HDMI input inside
  JARVIS, catches the remote there and posts each key to `/api/hdmi/key`, which presses it in that
  Chrome through its DevTools port (9333, on 127.0.0.1 only). MENU changes HDMI input. On the TV's
  own HDMI source, outside JARVIS, the remote does not reach the page.

The sites it opens keep their own logins, one per way in, and were made for a mouse: on the TV the
pointer comes back for them, over HDMI Chrome's spatial navigation moves between links.

## Telecomando, the iPhone remote

[`jarvis-ios/`](jarvis-ios/): a touch surface (or arrows), volume with the phone's own buttons,
playback, every app on the TV, the dock's sites and the Mini PC screen, films from the library,
Ambilight, sleep timer, power. Also Control Center buttons, Home Screen widgets and Siri actions.
While the TV is on, opening the app leaves volume, mute, pause and power on the Lock Screen, and in
the Dynamic Island on the iPhones that have one (a Live Activity: iOS ends it after eight hours).
It talks to jarvis-server's `/api/remote*`, which holds the TV's credentials.

```sh
cd apps/tv/jarvis-ios
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer   # the selected 26.1.1 has no iOS platform
xcodegen generate
xcodebuild -project Telecomando.xcodeproj -scheme Telecomando -configuration Release \
  -destination "platform=iOS,id=<udid>" -allowProvisioningUpdates DEVELOPMENT_TEAM=<team> \
  -derivedDataPath build build
xcrun devicectl device install app --device <udid> build/Build/Products/Release-iphoneos/Telecomando.app
```

TestFlight ("Telecomando DG" in App Store Connect, internal testers only, so no Apple review). Raise
`CURRENT_PROJECT_VERSION` in `project.yml` first; the group "Family" gets every new build by itself:

```sh
xcodegen generate
xcodebuild archive -project Telecomando.xcodeproj -scheme Telecomando -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Telecomando.xcarchive \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=<team>
xcodebuild -exportArchive -archivePath build/Telecomando.xcarchive \
  -exportOptionsPlist Support/ExportOptions.plist -exportPath build/export -allowProvisioningUpdates
```

UI tests: `node UITests/fake-server.mjs`, then the scheme's tests, on a simulator with a Dynamic
Island. A simulator only ever talks to that fake server, never to the real TV.
The TV answers 500 for the icons of sideloaded apps and Prime Video; those show an initial. Its
apps take no text from outside, so the keyboard only types into the Mini PC page.

## Known, not yet fixed

- The studio home was built and compiled on 2026-11-13 but **not yet seen on the set**
  (the TV was unreachable that day). If the drum reads concave — side cards turned
  *toward* you — flip `TURN_AWAY` in `CylinderLayout.kt`; it is the one sign that
  depends on how View `rotationY` maps to the screen.
- The launcher opens **two** WebSocket connections on start. Harmless — the server
  broadcasts to every TV client — but wrong.
- The speaking envelope is a smoothed random walk, not a real level: Android's TTS
  exposes nothing but word boundaries (`onRangeStart`) while it speaks.
