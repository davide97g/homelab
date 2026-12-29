const KEY = process.env.OPENAI_API_KEY;

// Only speech to text for the phone's recordings; the answers come from brain.js.
const STT_MODEL = process.env.OPENAI_STT_MODEL || 'whisper-1';

async function call(path, { body, headers = {} }) {
  if (!KEY) throw new Error('OPENAI_API_KEY is not set');
  const res = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, ...headers },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`OpenAI ${path} ${res.status}: ${detail.slice(0, 400)}`);
  }
  return res.json();
}

/** @param audio {Buffer} whatever the phone's MediaRecorder produced. */
export async function transcribe(audio, filename = 'clip.webm', language = 'it') {
  const form = new FormData();
  form.append('file', new Blob([audio]), filename);
  form.append('model', STT_MODEL);
  form.append('language', language);
  const out = await call('audio/transcriptions', { body: form });
  return out.text?.trim() ?? '';
}
