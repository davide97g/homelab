// The remote, over HDMI: keys the launcher catches while it shows the mini PC's input
// (HdmiActivity) are pressed in the Chrome that hdmi/homelab-tv.sh runs full screen there.
//
// They go through Chrome's DevTools port, which that Chrome opens on 127.0.0.1 only. This
// container is on the host's network, so it reaches it without uinput or any privilege.

import WebSocket from 'ws';

const PORT = Number(process.env.HDMI_CDP_PORT || 9333);
const HOME = process.env.HDMI_HOME || 'http://localhost:8820/';   // OpenTV, see apps/tv/README.md

const key = (name, vk, text) => ({ key: name, code: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text } : {}) });
const KEYS = {
  Up: key('ArrowUp', 38), Down: key('ArrowDown', 40), Left: key('ArrowLeft', 37), Right: key('ArrowRight', 39),
  Ok: key('Enter', 13, '\r'), Delete: key('Backspace', 8),
  ...Object.fromEntries([...'0123456789'].map((d) => [d, { ...key(d, 48 + Number(d), d), code: `Digit${d}` }])),
};
const PLAY_PAUSE = "(()=>{const v=document.querySelector('video,audio');if(v)v.paused?v.play():v.pause()})()";

let page = null;     // the open connection to the tab in front
let nextId = 0;

async function connect() {
  if (page?.ws.readyState === WebSocket.OPEN) return page;
  let tabs;
  try {
    tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(2000) })).json();
  } catch {
    throw new Error('Chrome non è aperto sul mini PC');
  }
  const tab = tabs.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!tab) throw new Error('nessuna pagina aperta sul mini PC');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  const waiting = new Map();
  const drop = () => {
    if (page?.ws === ws) page = null;
    for (const { reject } of waiting.values()) reject(new Error('Chrome si è chiuso'));
    waiting.clear();
  };
  ws.on('close', drop);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.on('error', drop);
  page = {
    ws,
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const t = setTimeout(() => { waiting.delete(id); reject(new Error('Chrome non risponde')); }, 3000);
      const done = (fn) => (v) => { clearTimeout(t); fn(v); };
      waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      ws.send(JSON.stringify({ id, method, params }));
    }),
  };
  return page;
}

/** Press one remote key. `{ exit: true }` means Back was pressed with nothing to go back to. */
async function pressNow(name, repeat) {
  const { send } = await connect();
  if (name === 'Home') { await send('Page.navigate', { url: HOME }); return {}; }
  if (name === 'PlayPause') { await send('Runtime.evaluate', { expression: PLAY_PAUSE, userGesture: true }); return {}; }
  if (name === 'Back') {
    const { currentIndex, entries } = await send('Page.getNavigationHistory');
    if (currentIndex === 0 || entries[currentIndex].url === HOME) return { exit: true };
    await send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
    return {};
  }
  const k = KEYS[name];
  if (!k) throw new Error('tasto sconosciuto');
  await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', autoRepeat: repeat, ...k });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
  return {};
}

// one at a time, in the order they were pressed
let queue = Promise.resolve();
const inOrder = (fn) => { const out = queue.then(fn); queue = out.catch(() => {}); return out; };
export const press = (name, repeat = false) => inOrder(() => pressNow(name, repeat));

/** Type into whatever field has the focus on the page. */
export const type = (text) => inOrder(async () => { await (await connect()).send('Input.insertText', { text }); });

export async function ready() {
  try { await connect(); return true; } catch { return false; }
}
