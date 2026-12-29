// The Bose Soundbar 500, over the home network.
//
// It takes the same websocket the Bose app uses (wss, port 8082, subprotocol "eco2"), but
// every message must carry a token from Bose's cloud. The iPhone app signs in once, on Bose's
// own page (with Google too), and hands over a one-time code; the tokens it buys stay here,
// in bose.json, and are renewed here. The protocol was worked out by https://github.com/cavefire/pybose.

import WebSocket from 'ws';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const HOST = process.env.SOUNDBAR_HOST || '192.168.15.101';
const FILE = path.join(process.env.DATA_DIR || '/data', 'bose.json');
const CLIENT = 'e284648d-3009-47eb-8e74-670c5330ae54';
const LOGIN = 'https://myboseid.bose.com/boseprodb2c.onmicrosoft.com';
const SCOPE = `openid email profile offline_access ${CLIENT}`;
const REDIRECT = 'bosemusic://auth/callback';
const API_KEY = '67616C617061676F732D70726F642D6D61647269642D696F73';   // the Bose app's own, public

// ── tokens ───────────────────────────────────────────────────────────────────

const readTokens = async () => JSON.parse(await readFile(FILE, 'utf8').catch(() => 'null'));
export const signedIn = async () => Boolean(await readTokens());

const expiry = (jwt) => {
  try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).exp * 1000; } catch { return 0; }
};

async function post(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15_000) });
  // the body can hold tokens: only ever report the status
  if (!res.ok) throw new Error(`Bose ha rifiutato l'accesso (${res.status})`);
  return res.json();
}

let renewing = null;
async function token() {
  const now = await readTokens();
  if (!now) throw new Error('Soundbar: manca l’accesso a Bose');
  if (expiry(now.access_token) > Date.now() + 120_000) return now.access_token;
  // one renewal at a time: each one spends the refresh token it was given
  renewing ??= (async () => {
    const id = await post(`${LOGIN}/B2C_1A_MBI_SUSI/oauth2/v2.0/token`,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'refresh_token', client_id: CLIENT, refresh_token: now.refresh }));
    const next = { ...now, refresh: id.refresh_token ?? now.refresh };
    // kept before the second step, which may fail after the old one is already spent
    await keep(next);
    const access_token = await deviceToken(id.id_token);
    await keep({ ...next, access_token });
    return access_token;
  })().finally(() => { renewing = null; });
  return renewing;
}

/** Bose's sign-in proves who you are; this swaps that for the token its products accept. */
async function deviceToken(idToken) {
  const bose = await post('https://id.api.bose.io/id-jwt-core/idps/aad/B2C_1A_MBI_SUSI/token',
    { 'Content-Type': 'application/json', 'X-ApiKey': API_KEY, 'X-Api-Version': '1', 'X-Software-Version': '1', 'X-Library-Version': '1' },
    JSON.stringify({ grant_type: 'id_token', id_token: idToken, client_id: CLIENT, scope: SCOPE }));
  return bose.access_token;
}

// Signing in: the secret half (the verifier) never leaves this process, so the code the
// phone sends back over the home network is worth nothing to anybody else.
const logins = new Map();
export function startLogin() {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('hex');
  if (logins.size > 20) logins.clear();
  logins.set(state, { verifier, until: Date.now() + 15 * 60_000 });
  const url = `${LOGIN}/oauth2/v2.0/authorize?${new URLSearchParams({
    p: 'B2C_1A_MBI_SUSI', response_type: 'code', client_id: CLIENT, scope: SCOPE, redirect_uri: REDIRECT, state,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), ui_locales: 'it-it',
  })}`;
  return { url, state };
}
export async function finishLogin({ state, code }) {
  const login = logins.get(state);
  logins.delete(state);
  if (!login || login.until < Date.now() || !code) throw new Error('Accesso scaduto, riprova');
  const id = await post(`${LOGIN}/oauth2/v2.0/token?p=B2C_1A_MBI_SUSI`, { 'Content-Type': 'application/x-www-form-urlencoded' },
    new URLSearchParams({ client_id: CLIENT, code_verifier: login.verifier, grant_type: 'authorization_code', scope: SCOPE, redirect_uri: REDIRECT, code: String(code) }));
  if (!id.refresh_token) throw new Error('Bose non ha dato un accesso duraturo');
  await keep({ access_token: await deviceToken(id.id_token), refresh: id.refresh_token });
  link?.ws.close();
}

async function keep(tokens) {
  await writeFile(`${FILE}.tmp`, JSON.stringify(tokens), { mode: 0o600 });
  await rename(`${FILE}.tmp`, FILE);
}

// ── the socket ───────────────────────────────────────────────────────────────

let link = null;         // { ws, device }
let opening = null;
let nextId = 1;
const waiting = new Map();
/** The last answer or notification for each resource, so drawing the remote asks nothing. */
const seen = new Map();
let can = new Set();

const WATCHED = ['/system/power/control', '/audio/volume', '/content/nowPlaying', '/audio/mode', '/audio/bass', '/audio/treble', '/audio/center'];

function open() {
  if (link?.ws.readyState === WebSocket.OPEN) return Promise.resolve(link);
  opening ??= new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://${HOST}:8082/?product=Madrid-iOS:31019F02-F01F-4E73-B495-B96D33AD3664`, 'eco2',
      { rejectUnauthorized: false, handshakeTimeout: 4000 });   // a certificate signed by Bose's private CA
    const slow = setTimeout(() => ws.terminate(), 6000);
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(slow);
      if (link?.ws === ws) link = null;
      seen.clear();
      for (const w of waiting.values()) w.reject(new Error('La soundbar ha chiuso il collegamento'));
      waiting.clear();
      reject(new Error('La soundbar non risponde'));
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      const h = m.header ?? {};
      if (!link && h.device) {           // it introduces itself first
        clearTimeout(slow);
        link = { ws, device: h.device };
        resolve(link);
      }
      if (h.msgtype === 'RESPONSE' && waiting.has(h.reqID)) {
        const w = waiting.get(h.reqID);
        waiting.delete(h.reqID);
        if (h.status === 200) w.resolve(m.body ?? {});
        else w.reject(new Error(`Soundbar: ${m.error?.message ?? h.status}`));
      } else if (h.resource && m.body && h.method === 'NOTIFY') {
        seen.set(h.resource, { ...seen.get(h.resource), ...m.body });
      }
    });
  }).then(async (l) => {
    const caps = await request(l, '/system/capabilities', 'GET');
    can = new Set((caps.group ?? []).flatMap((g) => (g.endpoints ?? []).map((e) => e.endpoint)));
    const watch = WATCHED.filter((r) => can.has(r));
    await request(l, '/subscription', 'PUT', { notifications: watch.map((resource) => ({ resource, version: 1 })) }, 2).catch(() => {});
    await Promise.all(watch.map(async (r) => seen.set(r, await request(l, r, 'GET').catch(() => null))));
    return l;
  }).catch((err) => { link?.ws.close(); throw err; }).finally(() => { opening = null; });
  return opening;
}

async function request(l, resource, method, body = {}, version = 1) {
  const jwt = await token();
  const reqID = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { waiting.delete(reqID); reject(new Error('La soundbar non risponde')); }, 5000);
    const done = (fn) => (v) => { clearTimeout(t); fn(v); };
    waiting.set(reqID, { resolve: done(resolve), reject: done(reject) });
    l.ws.send(JSON.stringify({ header: { device: l.device, method, msgtype: 'REQUEST', reqID, resource, status: 200, token: jwt, version }, body }));
  });
}

async function ask(resource, method, body) {
  const out = await request(await open(), resource, method, body);
  if (WATCHED.includes(resource)) seen.set(resource, { ...seen.get(resource), ...out });
  return out;
}

// ── what the phone sees and does ─────────────────────────────────────────────

/** null when it cannot be reached; { signedIn: false } until somebody signs in. */
export async function state() {
  if (!await signedIn()) return { signedIn: false };
  try { await open(); } catch (err) { console.error('soundbar:', err.message); return null; }
  const v = seen.get('/audio/volume'), mode = seen.get('/audio/mode');
  const tone = (name) => {
    const t = seen.get(`/audio/${name}`);
    return t?.properties ? { current: t.value, min: t.properties.min, max: t.properties.max, step: t.properties.step || 1 } : null;
  };
  const playing = seen.get('/content/nowPlaying');
  const item = playing?.container?.contentItem ?? {};
  return {
    signedIn: true,
    on: seen.get('/system/power/control')?.power === 'ON',
    volume: v ? { current: v.value, min: v.min ?? 0, max: v.max ?? 100, muted: Boolean(v.muted) } : null,
    dialogue: mode?.properties?.supportedValues?.includes('DIALOG') ? mode.value === 'DIALOG' : null,
    bass: tone('bass'), treble: tone('treble'), center: tone('center'),
    source: item.source === 'PRODUCT' ? item.sourceAccount : item.source ?? null,
  };
}

export async function setVolume({ current, delta, muted }) {
  await open();
  const now = seen.get('/audio/volume') ?? {};
  const to = Number.isFinite(delta) ? now.value + delta : current;
  const body = {};
  if (Number.isFinite(to)) body.value = Math.round(Math.max(now.min ?? 0, Math.min(now.max ?? 100, to)));
  if (typeof muted === 'boolean') body.muted = muted;
  return ask('/audio/volume', 'PUT', body);
}

export const toggleMute = async () => { await open(); return setVolume({ muted: !seen.get('/audio/volume')?.muted }); };

export async function set({ on, dialogue, source, transport, ...tones }) {
  if (typeof on === 'boolean') await ask('/system/power/control', 'POST', { power: on ? 'ON' : 'OFF' });
  if (typeof dialogue === 'boolean') await ask('/audio/mode', 'POST', { value: dialogue ? 'DIALOG' : 'NORMAL' });
  for (const name of ['bass', 'treble', 'center']) {
    if (Number.isFinite(tones[name])) await ask(`/audio/${name}`, 'POST', { value: Math.round(tones[name]) });
  }
  if (source === 'tv') await ask('/content/playbackRequest', 'POST', { source: 'PRODUCT', sourceAccount: 'TV' });
  if (source === 'bluetooth') await ask('/content/playbackRequest', 'POST', { source: 'BLUETOOTH', sourceAccount: '' });
  if (['PLAY', 'PAUSE', 'SKIPNEXT', 'SKIPPREVIOUS'].includes(transport)) await ask('/content/transportControl', 'PUT', { state: transport });
}

/** The soundbar goes on and off with the TV, but is left alone while it plays something else. */
export async function follow(tvOn) {
  const now = await state();
  if (!now?.signedIn) return;
  if (tvOn && !now.on) await set({ on: true, source: 'tv' });
  if (!tvOn && now.on && now.source === 'TV') await set({ on: false });
}

/** For checking by hand which settings this model has. */
export const read = (resource) => ask(resource, 'GET');
export const abilities = async () => { await open(); return [...can].sort(); };
