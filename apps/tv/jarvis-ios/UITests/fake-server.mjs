// A TV that remembers what it was asked: GET /log returns and clears it.
import { createServer } from 'node:http';
let log = [];
const state = { on: true, volume: { current: 20, min: 10, max: 60, muted: false }, ambilight: { on: true, style: 'video' }, app: { package: 'a.b', name: 'Cinema' },
  nowPlaying: { id: 'f1', name: 'Un film di prova', year: 2020, paused: false, position: 600, duration: 6000 }, miniPc: true,
  soundbar: { signedIn: true, on: true, dialogue: false, bass: { current: 0, min: -100, max: 100, step: 10 }, treble: { current: 0, min: -100, max: 100, step: 10 }, center: { current: 0, min: -100, max: 100, step: 10 }, source: 'TV' }, sleepAt: null };
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c)).on('end', () => {
    if (req.method === 'POST') log.push(`${req.url} ${body}`);
    const out = { '/healthz': 'ok', '/api/remote': state, '/api/remote/apps': { apps: [{ name: 'Netflix', package: 'com.netflix.ninja' }], sites: [{ id: 's1', name: 'Casa' }] },
      '/api/showcase': { items: [{ id: 'f1', title: 'Un film di prova', year: 2020, durationSeconds: 6000, positionSeconds: 600, image: null }] }, '/log': log }[req.url];
    if (req.url === '/log') log = [];
    if (req.method === 'GET' && out === undefined) { res.statusCode = 404; return res.end('{}'); }
    res.end(typeof out === 'string' ? out : JSON.stringify(out ?? { ok: true }));
  });
}).listen(8798, '127.0.0.1');
