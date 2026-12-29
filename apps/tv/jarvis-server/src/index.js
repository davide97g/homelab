import express from 'express';
import multer from 'multer';
import { WebSocketServer } from 'ws';
import { Bonjour } from 'bonjour-service';
import { createServer } from 'node:http';
import { snapshot, describe } from './homelab.js';
import { transcribe, chat, systemPrompt, TOOLS } from './openai.js';
import * as jf from './jellyfin.js';
import * as tv from './jointspace.js';
import * as sites from './sites.js';
import * as quiz from './quiz.js';
import * as hdmi from './hdmi.js';
import * as soundbar from './soundbar.js';

const PORT = Number(process.env.PORT || 8787);
const JELLYFIN_PACKAGE = 'org.jellyfin.androidtv';

const app = express();
const http = createServer(app);

app.use(express.json());
app.use(express.static('public'));

// ── TV clients ─────────────────────────────────────────────────────────────────
const wss = new WebSocketServer({ server: http, path: '/ws' });
const tvs = new Set();

wss.on('connection', async (ws) => {
  tvs.add(ws);
  ws.on('close', () => tvs.delete(ws));
  ws.on('error', () => tvs.delete(ws));
  // The launcher can hold more than one socket open across a relaunch, so every
  // frame goes to all of them rather than to "the" TV.
  ws.send(JSON.stringify(await snapshot()));
  ws.send(JSON.stringify({ type: 'sites', sites: await sites.list() }));
});

function broadcast(frame) {
  const text = JSON.stringify(frame);
  for (const ws of tvs) {
    if (ws.readyState === ws.OPEN) ws.send(text);
  }
}

// ── tools ──────────────────────────────────────────────────────────────────────

const pick = (items, query) => {
  if (items.length === 0) return null;
  const q = query.toLowerCase();
  // Prefer an exact-ish title match, then a film over an episode: "metti harry
  // potter" means the movie, even when an episode's name also matches.
  const rank = (i) =>
    (i.name.toLowerCase() === q ? 0 : i.name.toLowerCase().startsWith(q) ? 1 : 2) * 10 +
    ({ Movie: 0, Series: 1, Episode: 2 }[i.type] ?? 3);
  return [...items].sort((a, b) => rank(a) - rank(b))[0];
};

const title = (i) => (i.year ? `${i.name} (${i.year})` : i.name);

/**
 * Start an item on the TV, opening Jellyfin first if it is closed.
 *
 * Re-sending PlayNow for whatever is *already* on screen does not restart it: the
 * app stops and falls back to its browse screen. So the already-playing case is
 * handled here instead of being sent to the TV.
 */
async function start(itemId) {
  let session = await jf.tvSession();

  if (session?.NowPlayingItem?.Id === itemId) {
    if (session.PlayState?.IsPaused) {
      await jf.control('resume');
      return { resumed: true };
    }
    return { alreadyPlaying: true };
  }

  if (!session) {
    // Nothing is listening yet. Ask the launcher to open the app, then wait for
    // the session to register before sending anything to it.
    // the TV opens it itself; the launcher is asked only when that is not paired
    await tv.openApp(JELLYFIN_PACKAGE).catch(() => broadcast({ type: 'launch', package: JELLYFIN_PACKAGE }));
    session = await jf.waitForSession();
    if (!session) return { error: 'Jellyfin non si è avviato sulla TV in tempo.' };
  }

  await jf.playOnTv(itemId, session.Id);
  return { started: true };
}

async function playMedia({ query }) {
  if (!jf.configured) return { ok: false, error: 'Jellyfin non è configurato.' };

  const hits = await jf.search(query);
  const item = pick(hits, query);
  if (!item) return { ok: false, error: `Nessun risultato per "${query}" nella libreria.` };

  const outcome = await start(item.id);
  if (outcome.error) return { ok: false, error: outcome.error };
  return { ok: true, playing: title(item), type: item.type, ...outcome };
}

async function searchMedia({ query }) {
  if (!jf.configured) return { ok: false, error: 'Jellyfin non è configurato.' };
  const hits = await jf.search(query);
  return { ok: true, count: hits.length, results: hits.slice(0, 5).map(title) };
}

const KEY_MAP = {
  volume_up: 'VolumeUp', volume_down: 'VolumeDown', mute: 'Mute',
  up: 'CursorUp', down: 'CursorDown', left: 'CursorLeft', right: 'CursorRight',
  ok: 'Confirm', back: 'Back', home: 'Home', options: 'Options',
};

async function tvKey({ key, repeat }) {
  if (!tv.configured) return { ok: false, error: 'La TV non è associata.' };
  const mapped = KEY_MAP[key];
  if (!mapped) return { ok: false, error: `tasto sconosciuto: ${key}` };
  const times = Math.min(10, Math.max(1, repeat || 1));
  for (let i = 0; i < times; i++) {
    await tv.sendKey(mapped);
    if (i < times - 1) await new Promise((r) => setTimeout(r, 180));
  }
  return { ok: true, key, repeat: times };
}

async function controlPlayback({ action }) {
  if (!jf.configured) return { ok: false, error: 'Jellyfin non è configurato.' };
  try {
    await jf.control(action);
    return { ok: true, action };
  } catch (err) {
    if (String(err.message).includes('no-session')) {
      return { ok: false, error: 'Non c\'è niente in riproduzione sulla TV.' };
    }
    throw err;
  }
}

const HANDLERS = {
  play_media: playMedia,
  search_media: searchMedia,
  control_playback: controlPlayback,
  tv_key: tvKey,
};

/**
 * Run the model, execute any tools it asks for, feed the results back, and return
 * what it finally says. Two rounds is enough for "search, then confirm"; more than
 * that and it is looping rather than working.
 */
async function answer(question, context, history = []) {
  const messages = [
    { role: 'system', content: systemPrompt(context) },
    ...history,
    { role: 'user', content: question },
  ];

  for (let round = 0; round < 3; round++) {
    const msg = await chat(messages, TOOLS);
    messages.push(msg);

    const calls = msg.tool_calls ?? [];
    if (calls.length === 0) return msg.content?.trim() ?? '';

    for (const call of calls) {
      const handler = HANDLERS[call.function.name];
      let result;
      try {
        const args = JSON.parse(call.function.arguments || '{}');
        console.log('tool:', call.function.name, args);
        result = handler ? await handler(args) : { ok: false, error: 'strumento sconosciuto' };
      } catch (err) {
        console.error('tool failed:', err);
        result = { ok: false, error: String(err.message || err) };
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }

  return 'Ho fatto un po\' di confusione, riprova.';
}

/** The homelab and the TV right now, as the plain text the model reads. */
async function currentContext() {
  let context = describe(await snapshot());
  const playing = await jf.nowPlaying().catch(() => null);
  if (playing) {
    context += ` Sulla TV è ${playing.paused ? 'in pausa' : 'in riproduzione'}: ${playing.name}.`;
  }
  return context;
}

// ── the phone asks, the TV answers ─────────────────────────────────────────────
const upload = multer({ limits: { fileSize: 25 * 1024 * 1024 } });

app.post('/api/ask', upload.single('audio'), async (req, res) => {
  try {
    const question = req.file
      ? await transcribe(req.file.buffer, req.file.originalname || 'clip.webm')
      : String(req.body.text || '').trim();

    if (!question) return res.status(400).json({ error: 'empty question' });

    broadcast({ type: 'transcript', text: question });

    const reply = await answer(question, await currentContext());

    broadcast({ type: 'say', text: reply, lang: 'it-IT' });
    res.json({ question, answer: reply });
  } catch (err) {
    console.error(err);
    // Say the failure out loud too: a silent TV is indistinguishable from a TV that
    // did not hear you, and the phone may already be back in a pocket.
    broadcast({ type: 'say', text: 'Scusa, qualcosa non ha funzionato.', lang: 'it-IT' });
    res.status(500).json({ error: String(err.message || err) });
  }
});

// ── Home Assistant's voice pipeline ────────────────────────────────────────────
// The Echo Dot (and the HA app) speak through Home Assistant: it does the speech to
// text and back, and asks here for the words in between. The custom integration in
// apps/home-assistant/custom_components/jarvis posts the turn plus the few before it,
// so "e il secondo?" still means something. Nothing goes to the TV: the reply is
// spoken by whichever device was asked.

const asTurn = (m) =>
  m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()
    ? { role: m.role, content: m.content.slice(0, 2000) }
    : null;

app.post('/api/converse', async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'empty text' });
    const history = (Array.isArray(req.body.history) ? req.body.history : [])
      .map(asTurn).filter(Boolean).slice(-8);
    console.log('converse:', text);
    res.json({ answer: await answer(text, await currentContext(), history) });
  } catch (err) {
    console.error('converse failed:', err);
    res.status(500).json({ error: String(err.message || err) });
  }
});

// ── direct control from the phone ──────────────────────────────────────────────
// Everything here is what the phone can do WITHOUT JointSpace pairing: the Jellyfin
// session covers transport, volume and mute, and our own launcher covers starting
// apps. A D-pad would need the paired HTTPS API on the TV's port 1926.

const guard = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    const msg = String(err.message || err);
    if (msg.includes('no-session')) {
      return res.status(409).json({ error: 'La TV non ha Jellyfin aperto.' });
    }
    console.error(err);
    res.status(500).json({ error: msg });
  }
};

app.get('/api/tv', guard(async () => {
  const base = jf.configured ? await jf.tvState() : { session: false, nowPlaying: null };
  return { ...base, remote: tv.configured };
}));

app.post('/api/playback', guard(async (req) => {
  await jf.control(String(req.body.action));
  return { ok: true };
}));

// No volume endpoint on purpose. Jellyfin's Android TV client advertises VolumeUp,
// SetVolume and ToggleMute but acts on none of them, and Philips handles volume
// outside Android entirely -- even a real KEYCODE_VOLUME_DOWN leaves streamVolume
// untouched. Volume needs the paired HTTPS API on the TV's port 1926.

app.post('/api/seek', guard(async (req) => {
  const { position, delta } = req.body;
  if (typeof delta === 'number') {
    const now = await jf.nowPlaying();
    if (!now) throw new Error('no-session');
    await jf.seek(Math.max(0, (now.position ?? 0) + delta));
  } else {
    await jf.seek(Number(position));
  }
  return { ok: true };
}));

app.post('/api/key', guard(async (req) => {
  if (!tv.configured) throw new Error('La TV non è associata (JointSpace).');
  const key = String(req.body.key || '');
  if (!tv.KEYS.has(key)) throw new Error(`tasto non consentito: ${key}`);
  await tv.sendKey(key);
  return { ok: true };
}));

app.post('/api/launch', guard(async (req) => {
  const pkg = String(req.body.package || '');
  if (!/^[a-zA-Z0-9_.]+$/.test(pkg)) throw new Error('bad package name');
  broadcast({ type: 'launch', package: pkg });
  return { ok: true };
}));

app.get('/api/search', guard(async (req) => {
  if (!jf.configured) return { results: [] };
  const q = String(req.query.q || '').trim();
  if (!q) return { results: [] };
  return { results: await jf.search(q, 12) };
}));

app.post('/api/play', guard(async (req) => {
  const itemId = String(req.body.itemId || '');
  if (!/^[a-f0-9-]+$/i.test(itemId)) throw new Error('bad item id');
  const out = await start(itemId);
  if (out.error) throw new Error(out.error);
  return { ok: true, ...out };
}));

/**
 * What the launcher puts behind its app rail: the films this TV is part-way through,
 * with the artwork proxied through here because the TV has no route to that Jellyfin.
 */
app.get('/api/showcase', async (_req, res) => {
  if (!jf.configured) return res.json({ items: [] });
  try {
    // resume first, topped up with the newest films: one half-watched film is a thin
    // showcase, and this library usually has exactly one
    const items = await jf.resume(5);
    if (items.length < 4) {
      const seen = new Set(items.map((i) => i.id));
      for (const i of await jf.latest(6)) {
        if (!seen.has(i.id) && items.length < 5) items.push(i);
      }
    }
    res.json({
      items: items.map((i) => ({
        id: i.id,
        package: JELLYFIN_PACKAGE,
        title: i.seriesName ? `${i.seriesName} · ${i.name}` : i.name,
        kicker: i.position ? 'Continua a guardare · Jellyfin' : 'Da vedere · Jellyfin',
        year: i.year,
        durationSeconds: i.duration,
        positionSeconds: i.position,
        image: i.image ? `/api/image/${i.image.id}?type=${i.image.type}&tag=${i.image.tag}` : null,
      })),
    });
  } catch (err) {
    console.error('showcase failed:', err.message);
    res.json({ items: [] });
  }
});

app.get('/api/image/:id', async (req, res) => {
  try {
    const out = await jf.image(req.params.id, {
      type: req.query.type || 'Backdrop',
      tag: req.query.tag,
      maxWidth: Math.min(1920, Number(req.query.w) || 1280),
    });
    // the launcher re-reads these on every resume; a day of caching keeps that free
    res.set('Content-Type', out.contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(out.body);
  } catch (err) {
    res.status(502).send(err.message);
  }
});

// ── web apps ───────────────────────────────────────────────────────────────────
// Sites the TV opens full screen from its dock. Edited from the phone page (behind
// Cloudflare Access on jarvis.davideghiotto.it); every change goes straight to the TV.

const pushSites = async () => broadcast({ type: 'sites', sites: await sites.list() });

const edit = (fn) => async (req, res) => {
  try {
    const out = await fn(req);
    await pushSites();
    res.json({ ok: true, ...out, sites: await sites.list() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

app.get('/api/sites', async (_req, res) => res.json({ sites: await sites.list() }));
app.post('/api/sites', edit(async (req) => ({ site: await sites.add(req.body) })));
app.put('/api/sites/:id', edit(async (req) => ({ site: await sites.update(req.params.id, req.body) })));
app.delete('/api/sites/:id', edit(async (req) => { await sites.remove(req.params.id); return {}; }));
app.post('/api/sites/:id/move', edit(async (req) => {
  await sites.move(req.params.id, Number(req.body.by) < 0 ? -1 : 1);
  return {};
}));

/** Open a site on the TV now, from the phone. */
app.post('/api/sites/:id/open', async (req, res) => {
  const site = await sites.get(req.params.id);
  if (!site) return res.status(404).json({ error: 'sito non trovato' });
  if (tvs.size === 0) return res.status(503).json({ error: 'la TV non è collegata' });
  broadcast({ type: 'open_url', id: site.id, name: site.name, url: site.url });
  res.json({ ok: true });
});

app.get('/api/sites/:id/icon', async (req, res) => {
  const out = await sites.icon(req.params.id);
  if (!out) return res.status(404).end();
  res.set('Content-Type', out.type);
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(out.body);
});

// ── the mini PC's own HDMI output ──────────────────────────────────────────────
app.get('/api/hdmi', async (_req, res) => res.json({ ready: await hdmi.ready() }));
app.post('/api/hdmi/key', async (req, res) => {
  try {
    res.json({ ok: true, ...await hdmi.press(String(req.body.key ?? ''), req.body.repeat === true) });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

app.post('/api/hdmi/text', guard(async (req) => {
  await hdmi.type(String(req.body.text ?? '').slice(0, 500));
  return { ok: true };
}));

// ── the iPhone app (apps/tv/jarvis-ios) ────────────────────────────────────────
// One call draws the whole remote. Each part may fail alone: a TV in deep standby
// answers nothing, and that is simply "off".
let sleep = null;   // { at, timer }

app.get('/api/remote', guard(async () => {
  const quiet = (p) => p.catch(() => null);
  const power = await quiet(tv.powerState());
  const on = power === 'On';
  const [bar, tvVolume, ambilight, pkg, playing, apps, screen] = await Promise.all([
    quiet(soundbar.state()),
    on ? quiet(tv.volume()) : null,
    on ? quiet(tv.ambilight()) : null,
    on ? quiet(tv.currentPackage()) : null,
    on && jf.configured ? quiet(jf.tvState()) : null,
    on ? quiet(tv.applications()) : null,
    hdmi.ready(),
  ]);
  // the sound comes out of the soundbar; the TV's own level is a stand-in until it is signed in
  return {
    on, volume: bar?.volume ?? tvVolume, ambilight, soundbar: bar,
    app: pkg ? { package: pkg, name: apps?.find((a) => a.package === pkg)?.name ?? null } : null,
    nowPlaying: playing?.nowPlaying ?? null,
    miniPc: screen,
    sleepAt: sleep?.at ?? null,
  };
}));

async function power(on) {
  await tv.power(on);
  await soundbar.follow(on).catch((err) => console.error('soundbar:', err.message));
}
app.post('/api/remote/power', guard(async (req) => { await power(req.body.on === true); return { ok: true }; }));
app.post('/api/remote/volume', guard(async (req) => {
  const { current, delta, muted, toggleMute } = req.body;
  if (await soundbar.signedIn()) {
    if (toggleMute) await soundbar.toggleMute();
    else await soundbar.setVolume({ current, delta, muted });
    return { ok: true };
  }
  // Not signed in to Bose: the TV passes its volume keys on over HDMI, but not a level set directly.
  const now = await tv.volume();
  if (toggleMute || (typeof muted === 'boolean' && muted !== now.muted)) await tv.sendKey('Mute');
  const steps = Number.isFinite(delta) ? delta : Number.isFinite(current) ? current - now.current : 0;
  for (let i = 0; i < Math.min(20, Math.abs(steps)); i++) await tv.sendKey(steps > 0 ? 'VolumeUp' : 'VolumeDown');
  return { ok: true };
}));
app.get('/api/remote/soundbar/login', guard(async () => soundbar.startLogin()));
app.post('/api/remote/soundbar/login', guard(async (req) => {
  await soundbar.finishLogin(req.body);
  return { ok: true, soundbar: await soundbar.state() };
}));
app.post('/api/remote/soundbar', guard(async (req) => {
  await soundbar.set(req.body);
  return { ok: true, soundbar: await soundbar.state() };
}));
app.post('/api/remote/ambilight', guard(async (req) => {
  await tv.setAmbilight(req.body);
  return { ok: true, ambilight: await tv.ambilight() };
}));

/** Turn the TV off in so many minutes; 0 forgets it. A restart of this server forgets it too. */
app.post('/api/remote/sleep', guard(async (req) => {
  const minutes = Math.min(240, Math.max(0, Number(req.body.minutes) || 0));
  clearTimeout(sleep?.timer);
  sleep = minutes === 0 ? null : {
    at: Date.now() + minutes * 60_000,
    timer: setTimeout(() => { sleep = null; power(false).catch((e) => console.error('sleep failed:', e.message)); }, minutes * 60_000),
  };
  return { ok: true, sleepAt: sleep?.at ?? null };
}));

app.get('/api/remote/apps', guard(async () => ({
  apps: (await tv.applications()).map(({ name, package: p }) => ({ name, package: p })),
  sites: (await sites.list()).map(({ id, name }) => ({ id, name })),
})));
app.get('/api/remote/apps/:pkg/icon', async (req, res) => {
  try {
    const out = await tv.appIcon(req.params.pkg);
    res.set('Content-Type', out.type);
    res.set('Cache-Control', 'public, max-age=604800');
    res.send(out.body);
  } catch (err) {
    res.status(404).send(err.message);
  }
});

/** Open an app, a site from the dock, or the mini PC's HDMI input. */
app.post('/api/remote/open', guard(async (req) => {
  const { package: pkg, site: id, miniPc } = req.body;
  if (pkg) { await tv.openApp(String(pkg)); return { ok: true }; }
  const site = id && await sites.get(String(id));
  if (!site && !miniPc) throw new Error('niente da aprire');
  // Sites and the HDMI screen live inside JARVIS: bring it to the front, wait for its socket.
  await tv.openLauncher();
  await new Promise((r) => setTimeout(r, 1200));
  for (let i = 0; tvs.size === 0 && i < 20; i++) await new Promise((r) => setTimeout(r, 300));
  if (tvs.size === 0) throw new Error('JARVIS non risponde sulla TV');
  broadcast(site ? { type: 'open_url', id: site.id, name: site.name, url: site.url } : { type: 'launch', package: 'jarvis:hdmi' });
  return { ok: true };
}));

// ── quiz night ─────────────────────────────────────────────────────────────────
// Public under /quiz (Access bypass), gated by each guest's own link. See quiz.js.
await quiz.mount(app);

app.get('/api/status', async (_req, res) => {
  try {
    res.json(await snapshot());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.get('/healthz', (_req, res) => res.send('ok'));

// ── status heartbeat ───────────────────────────────────────────────────────────
setInterval(async () => {
  if (tvs.size === 0) return;      // nobody is looking; do not probe nine ports for nothing
  try {
    broadcast(await snapshot());
  } catch (err) {
    console.error('status failed:', err.message);
  }
}, 10_000);

// ── discovery ──────────────────────────────────────────────────────────────────
// The box's LAN address is a DHCP lease that has moved before and broke every config
// with an IP in it. Advertising the service lets other clients follow it.
const bonjour = new Bonjour();
const advert = bonjour.publish({ name: 'JARVIS', type: 'jarvis', protocol: 'tcp', port: PORT });

http.listen(PORT, () => {
  console.log(`jarvis-server on :${PORT}`);
  console.log(`jellyfin ${jf.configured ? 'configured' : 'NOT configured'}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    advert.stop?.();
    bonjour.destroy();
    http.close(() => process.exit(0));
  });
}
