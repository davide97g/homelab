import https from 'node:https';
import crypto from 'node:crypto';
import dgram from 'node:dgram';

const HOST = process.env.TV_HOST || '192.168.15.106';
const PORT = 1926;
const ID = process.env.JOINTSPACE_ID || '';
const KEY = process.env.JOINTSPACE_KEY || '';
// the set's Wi-Fi card, which answers wake-on-LAN while the TV is in standby
const MAC = process.env.TV_MAC || '7C:27:BC:4D:8B:6E';

export const configured = Boolean(ID && KEY);

// The TV serves a self-signed cert and is the only thing on this address, so pinning
// is pointless and verification only gets in the way. keepAlive matters more than it
// looks: this TV's TLS handshake is slow and flaky, and a fresh one per key press
// drops requests, so the digest challenge and the real call must share one socket.
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true, maxSockets: 1 });

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function parseChallenge(header) {
  const out = {};
  for (const m of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,]*))/g)) {
    out[m[1]] = m[2] ?? m[3];
  }
  return out;
}

function digestHeader(challenge, method, uri) {
  challenge.uses = (challenge.uses ?? 0) + 1;
  const nc = challenge.uses.toString(16).padStart(8, '0');
  const cnonce = crypto.randomBytes(8).toString('hex');
  const ha1 = md5(`${ID}:${challenge.realm}:${KEY}`);
  const ha2 = md5(`${method}:${uri}`);
  const qop = challenge.qop?.split(',')[0].trim() || 'auth';
  const response = md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
  let h =
    `Digest username="${ID}", realm="${challenge.realm}", nonce="${challenge.nonce}", ` +
    `uri="${uri}", qop=${qop}, nc=${nc}, cnonce="${cnonce}", response="${response}"`;
  if (challenge.opaque) h += `, opaque="${challenge.opaque}"`;
  return h;
}

function once(method, uri, body, authHeader) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: HOST, port: PORT, path: uri, method, agent,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body ? Buffer.byteLength(body) : 0,
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        timeout: 8000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          resolve({ status: res.statusCode, headers: res.headers, raw, body: raw.toString() });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('TV request timed out')));
    if (body) req.write(body);
    req.end();
  });
}

// The last challenge is reused, so a key press is one round trip instead of two; when the
// TV no longer takes it, it answers 401 with a new one and the call goes round again.
let known = null;

async function call(method, path, payload) {
  if (!configured) throw new Error('jointspace not paired');
  const uri = `/6/${path}`;
  const body = payload != null ? JSON.stringify(payload) : undefined;

  const challenge = await once(method, uri, body, known && digestHeader(known, method, uri));
  if (challenge.status !== 401) {
    if (challenge.status >= 400) throw new Error(`TV ${method} ${path} -> ${challenge.status}`);
    return challenge;
  }
  const www = challenge.headers['www-authenticate'];
  if (!www) throw new Error('no digest challenge from TV');

  known = parseChallenge(www);
  const authed = await once(method, uri, body, digestHeader(known, method, uri));
  if (authed.status >= 400) throw new Error(`TV ${method} ${path} -> ${authed.status}`);
  return authed;
}

export async function sendKey(key) {
  await call('POST', 'input/key', { key });
}

export async function powerState() {
  const res = await call('GET', 'powerstate');
  return JSON.parse(res.body || '{}').powerstate ?? null;
}

const get = async (path) => JSON.parse((await call('GET', path)).body || '{}');

export const volume = () => get('audio/volume');
export async function setVolume({ current, muted }) {
  const now = await volume();
  const next = {
    muted: typeof muted === 'boolean' ? muted : now.muted,
    current: Number.isFinite(current) ? Math.round(Math.max(now.min, Math.min(now.max, current))) : now.current,
  };
  await call('POST', 'audio/volume', next);
  return { ...now, ...next };
}

/** Standby or on. In deep standby only the wake packet gets through, so on sends both. */
export async function power(on) {
  if (!on) return void await call('POST', 'powerstate', { powerstate: 'Standby' });
  await wake();
  await call('POST', 'powerstate', { powerstate: 'On' }).catch(() => {});
}

function wake() {
  const mac = Buffer.from(MAC.replace(/[^0-9a-f]/gi, ''), 'hex');
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(mac)]);
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { s.close(); resolve(); });
    s.bind(() => {
      s.setBroadcast(true);
      const to = HOST.replace(/\.\d+$/, '.255');
      s.send(packet, 9, to, () => s.send(packet, 9, HOST, () => { s.close(); resolve(); }));
    });
  });
}

// The looks offered on the phone. The names are the TV's own.
export const AMBILIGHT = {
  video: { styleName: 'FOLLOW_VIDEO', isExpert: false, menuSetting: 'VIVID' },
  music: { styleName: 'FOLLOW_AUDIO', isExpert: false, menuSetting: 'ENERGY_ADAPTIVE_COLORS' },
  lounge: { styleName: 'Lounge light', isExpert: false, menuSetting: 'HOT_LAVA' },
};
export async function ambilight() {
  const { power: p } = await get('ambilight/power');
  const { styleName } = await get('ambilight/currentconfiguration');
  const style = Object.keys(AMBILIGHT).find((k) => AMBILIGHT[k].styleName.toLowerCase() === String(styleName).toLowerCase());
  return { on: p === 'On', style: style ?? null };
}
export async function setAmbilight({ on, style }) {
  if (typeof on === 'boolean') await call('POST', 'ambilight/power', { power: on ? 'On' : 'Off' });
  if (style) {
    if (!AMBILIGHT[style]) throw new Error('stile sconosciuto');
    await call('POST', 'ambilight/currentconfiguration', AMBILIGHT[style]);
  }
}

export const currentPackage = async () => (await get('activities/current')).component?.packageName ?? null;

let apps = null;
const icons = new Map();
/** Every app the TV can open, once each. Read again after ten minutes. */
export async function applications() {
  if (apps && Date.now() - apps.at < 600_000) return apps.list;
  const { applications: all = [] } = await get('applications');
  const seen = new Set();
  const list = all.filter((a) => {
    const pkg = a.intent?.component?.packageName;
    return pkg && !seen.has(pkg) && seen.add(pkg);
  }).map((a) => ({ id: a.id, name: a.label, package: a.intent.component.packageName, intent: a.intent }));
  apps = { at: Date.now(), list };
  return list;
}
const byPackage = async (pkg) => {
  const app = (await applications()).find((a) => a.package === pkg);
  if (!app) throw new Error('app non installata sulla TV');
  return app;
};
/** Works whatever is on screen, unlike asking the launcher, which has to be running. */
export async function openApp(pkg) {
  await call('POST', 'activities/launch', { intent: (await byPackage(pkg)).intent });
}
export async function appIcon(pkg) {
  if (!icons.has(pkg)) {
    const res = await call('GET', `applications/${(await byPackage(pkg)).id}/icon`);
    icons.set(pkg, { type: res.headers['content-type'] || 'image/png', body: res.raw });
  }
  return icons.get(pkg);
}
/** JARVIS itself, on its home screen. It is left out of the TV's own list when it is HOME. */
export const openLauncher = () => call('POST', 'activities/launch', { intent: {
  action: 'android.intent.action.MAIN',
  component: { packageName: 'it.davideghiotto.jarvistv', className: 'it.davideghiotto.jarvistv.HomeActivity' },
} });

// The keys the phone remote and the assistant are allowed to send. Kept to an
// allowlist so a bad value can never reach the TV, and every one was confirmed 200.
export const KEYS = new Set([
  'VolumeUp', 'VolumeDown', 'Mute',
  'CursorUp', 'CursorDown', 'CursorLeft', 'CursorRight', 'Confirm', 'Back', 'Home', 'Options',
  'PlayPause', 'Play', 'Pause', 'Stop', 'FastForward', 'Rewind', 'Next', 'Previous',
  'Source', 'Info', 'Adjust', 'Subtitle', 'AmbilightOnOff',
  ...Array.from({ length: 10 }, (_, d) => `Digit${d}`),
]);
