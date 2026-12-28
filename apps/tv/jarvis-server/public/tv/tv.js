// The house on the living-room TV: five channels, one focus.
//
//   ▲ ▼     change channel       1-5   jump to a channel, from the remote's digits
//   ◀ ▶     move inside it       OK    open what is in front
//
// Same page for both ways in: the JARVIS launcher's web app on the TV (WebAppActivity)
// and Chrome full screen on the mini PC's HDMI output. A pointer works too.

const GAMES = 'https://videogiochi.davideghiotto.it';
const game = (slug, title, meta) => ({ label: title, title, meta, action: 'OK per giocare', url: `${GAMES}/${slug}/`, thumb: `img/${slug}-s.jpg`, back: `img/${slug}.jpg` });
const link = (label, title, meta, url, action) => ({ label, title, meta, url, action });

const cinema = link('Tutto Cinema', 'Cinema', 'Film e serie di casa', 'https://cinema.davideghiotto.it/', 'OK per aprire');

const channels = [
  { name: 'Film', ground: '#2a1a2e', items: [cinema] },
  { name: 'Foto', ground: '#0e3440', items: [
    link('Tutte le foto', 'Foto', 'Dalla più recente', 'https://memories.davideghiotto.it/', 'OK per aprire'),
    link('Album', 'Album', 'Le raccolte che hai preparato', 'https://memories.davideghiotto.it/albums', 'OK per aprire'),
    link('Persone', 'Persone', 'Le foto divise per chi c’è', 'https://memories.davideghiotto.it/people', 'OK per aprire'),
    link('Luoghi', 'Luoghi', 'Le foto divise per città', 'https://memories.davideghiotto.it/places', 'OK per aprire'),
  ] },
  { name: 'Musica', ground: '#4a2217', items: [
    link('Cassette', 'Cassette', 'La musica di casa', 'https://cassette.davideghiotto.it/', 'OK per aprire'),
    link('Preferiti', 'Preferiti', 'I brani a cui hai messo il cuore', 'https://cassette.davideghiotto.it/liked', 'OK per aprire'),
    link('Playlist', 'Playlist', 'Le tue playlist', 'https://cassette.davideghiotto.it/playlists', 'OK per aprire'),
  ] },
  // Only games that start with OK and play with the arrows (tried one by one, keyboard only).
  { name: 'Giochi', ground: '#1d3524', items: [
    game('attraversa-milano', 'Attraversa Milano', 'Strade, tram e Navigli · frecce per saltare'),
    game('cantina', 'Morecia', 'Un topino, le briciole e il vino che sale · frecce'),
    game('fusillo', 'Fusillo', 'La polpetta in caduta libera · ◀ ▶ per girare'),
    game('puntina', 'Puntina', 'Resta nel solco del disco · ◀ ▶ per girare'),
    game('girotondo', 'Girotondo', 'Infilati nei varchi · ◀ ▶ per girare'),
    link('Tutti i giochi', 'Tutti i giochi', 'Alcuni vogliono mouse o telefono', `${GAMES}/`, 'OK per aprire'),
  ] },
  { name: 'Casa', ground: '#1f2a4d', items: [
    link('Stato', 'Casa', 'Chiedo al mini PC come sta', 'https://status.davideghiotto.it/', 'OK per la pagina di stato'),
  ] },
];

const $ = (name) => document.getElementById(name);
const id = (item) => item.url ?? item.label;
const saved = JSON.parse(sessionStorage.getItem('tv') || '{}');
let ch = Math.min(saved.ch ?? 0, channels.length - 1);
const at = channels.map((_, i) => saved.at?.[i] ?? 0);
// what was in front of each channel when the page was left, until its list has loaded once
const want = channels.map((_, i) => saved.front?.[i]);
const front = channels.map((_, i) => saved.front?.[i]);

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

channels.forEach((c, i) => {
  const b = el('button'); b.tabIndex = -1;
  b.append(el('b', '', String(i + 1)), c.name);
  b.onclick = () => tune(i);
  $('dial').append(b);
});

// ── drawing ──────────────────────────────────────────────────────────────────

function drawStrip() {
  $('strip').replaceChildren(...channels[ch].items.map((it, i) => {
    const card = el('div', it.down ? 'card down' : 'card');
    card.setAttribute('role', 'option');
    card.setAttribute('aria-label', it.title);
    if (it.thumb) { const im = el('img'); im.src = it.thumb; im.alt = ''; im.onerror = () => { im.remove(); if (!it.label) card.append(el('span', '', it.title)); }; card.append(im); }
    if (it.label) { card.append(el('span', '', it.label)); card.classList.toggle('named', Boolean(it.thumb)); }
    if (it.progress) { const p = el('i'); p.style.width = `${it.progress * 100}%`; card.append(p); }
    card.onmouseenter = () => { if (moved) { at[ch] = i; focus(); } };
    card.onclick = () => { at[ch] = i; focus(); open(); };
    return card;
  }));
}

function focus() {
  const { items } = channels[ch];
  at[ch] = Math.max(0, Math.min(at[ch], items.length - 1));
  const it = items[at[ch]];
  [...$('strip').children].forEach((c, i) => { c.classList.toggle('on', i === at[ch]); c.setAttribute('aria-selected', i === at[ch]); });
  // the focused card stays put on the left until the row has nothing more to show
  const step = 39.4, visible = 142, width = items.length * step;
  $('strip').style.transform = `translateX(${-Math.min(at[ch] * step, Math.max(0, width - visible))}rem)`;
  $('title').textContent = it.title;
  $('title').className = it.title.length > 24 ? 'long' : '';
  $('meta').textContent = it.meta ?? '';
  $('action').textContent = it.action ?? '';
  backdrop(it.back);
  front[ch] = want[ch] ?? id(it);
  sessionStorage.setItem('tv', JSON.stringify({ ch, at, front }));
}

let backTimer;
function backdrop(src) {
  clearTimeout(backTimer);
  // wait for the arrow to settle: running along the row must not decode five stills
  backTimer = setTimeout(() => {
    const now = $('backs').querySelector('.on');
    if ((now?.dataset.src ?? '') === (src ?? '')) return;
    const swap = (next) => {
      now?.classList.remove('on');
      next?.classList.add('on');
      setTimeout(() => $('backs').querySelectorAll('img:not(.on)').forEach((n) => n.remove()), 500);
    };
    if (!src) return swap(null);
    const im = el('img'); im.dataset.src = src; im.alt = '';
    im.onload = () => { if (channels[ch].items[at[ch]].back !== src) return im.remove(); im.offsetWidth; swap(im); };
    im.onerror = () => { im.remove(); swap(null); };
    $('backs').append(im); im.src = src;
  }, 140);
}

let osdTimer;
function tune(i, quiet) {
  ch = (i + channels.length) % channels.length;
  document.documentElement.style.setProperty('--ground', channels[ch].ground);
  [...$('dial').children].forEach((b, n) => b.classList.toggle('on', n === ch));
  drawStrip(); focus();
  if (quiet) return;
  $('osd').textContent = ch + 1;
  $('osd').classList.add('on');
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => $('osd').classList.remove('on'), 1100);
}

function open() {
  const it = channels[ch].items[at[ch]];
  if (!it.url) return;
  document.body.classList.add('leaving');
  location.href = it.url;
}
// coming back restores this page from memory, still dimmed: undim it and catch up
addEventListener('pageshow', () => { document.body.classList.remove('leaving'); refresh(); });

// ── input ────────────────────────────────────────────────────────────────────

let moved = false;
addEventListener('mousemove', () => { moved = true; });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  moved = false;
  if (e.key === 'ArrowUp') tune(ch - 1);
  else if (e.key === 'ArrowDown') tune(ch + 1);
  else if (e.key === 'ArrowLeft') { at[ch]--; focus(); }
  else if (e.key === 'ArrowRight') { at[ch]++; focus(); }
  else if (e.key === 'Enter') { if (!e.repeat) open(); }
  else if (/^[1-9]$/.test(e.key)) { if (channels[e.key - 1]) tune(e.key - 1); }
  else return;
  e.preventDefault();
});

// ── what is live ─────────────────────────────────────────────────────────────

const get = async (url) => {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 10000);
  try { const r = await fetch(url, { signal: ctrl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
};
const left = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

const loaded = channels.map(() => false);
function put(i, items) {
  if (JSON.stringify(items) === JSON.stringify(channels[i].items)) return;
  // Keep the same thing in front when the list under it changes. On the first load that is
  // whatever was there last time, or the first of the list: never the stand-in link.
  const was = loaded[i] ? id(channels[i].items[at[i]]) : want[i];
  at[i] = Math.max(0, items.findIndex((x) => id(x) === was));
  loaded[i] = true; want[i] = undefined;
  channels[i].items = items;
  if (i === ch) { drawStrip(); focus(); }
}

async function films() {
  try {
    const { items } = await get('/api/showcase');
    put(0, [...items.map((f) => {
      const cut = f.title.lastIndexOf(' · ');
      const episode = cut > 0 ? f.title.slice(cut + 3) : '';
      const rest = f.positionSeconds ? `mancano ${left(f.durationSeconds - f.positionSeconds)}` : f.durationSeconds ? left(f.durationSeconds) : '';
      return {
        title: cut > 0 ? f.title.slice(0, cut) : f.title,
        meta: [episode, f.year, rest].filter(Boolean).join(' · '),
        action: f.positionSeconds ? 'OK per riprendere' : 'OK per vedere',
        url: `https://cinema.davideghiotto.it/item/${f.id}`,
        thumb: f.image && `${f.image}&w=480`, back: f.image && `${f.image}&w=1280`,
        progress: f.positionSeconds ? f.positionSeconds / f.durationSeconds : 0,
      };
    }), cinema]);
  } catch { /* Cinema itself is still there to open */ }
}

const PLAIN = { jellyfin: 'Film', jellyseerr: 'Richieste', qbit: 'Download', radarr: 'Ricerca film', sonarr: 'Ricerca serie', grafana: 'Grafici', dokploy: 'Pubblicazione app', traefik: 'Siti' };
async function house() {
  const page = { url: 'https://status.davideghiotto.it/', action: 'OK per la pagina di stato', label: 'Stato' };
  try {
    const { host, services } = await get('/api/status');
    const down = services.filter((s) => !s.up);
    const up = host.uptime.replace(/(\d+)d (\d+)h/, (_, d, h) => `${d} giorni e ${h} ore`);
    put(4, [
      { ...page, down: down.length > 0,
        title: down.length === 0 ? 'Tutto acceso' : down.length === 1 ? `${PLAIN[down[0].name] ?? down[0].name} non risponde` : `${down.length} servizi non rispondono`,
        meta: `Mini PC acceso da ${up} · memoria ${host.memUsed} di ${host.memTotal} GB · processore ${host.cpu}%` },
      ...services.map((s) => ({ label: PLAIN[s.name] ?? s.name, title: PLAIN[s.name] ?? s.name, down: !s.up, meta: s.up ? `${s.name} risponde` : `${s.name} non risponde` })),
    ]);
  } catch {
    put(4, [{ ...page, down: true, title: 'Il mini PC non risponde', meta: 'Controlla che sia acceso e in rete' }]);
  }
}

const tick = () => { $('clock').textContent = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); };
function refresh() { tick(); films(); house(); }
setInterval(tick, 5000);
setInterval(() => { if (!document.hidden) house(); }, 30000);
setInterval(() => { if (!document.hidden) films(); }, 300000);

tune(ch, true);
