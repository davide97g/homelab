// Claude Code on the host (apps/tv/jarvis-brain). It keeps one session per conversation
// and calls back into /mcp here for its tools.
const BRAIN = process.env.BRAIN_URL || 'http://127.0.0.1:18790';

export async function answer({ text, context, history = [], conversation }) {
  const res = await fetch(`${BRAIN}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, context, history, conversation }),
    // between the brain's own limit (34 s) and Home Assistant's (40 s)
    signal: AbortSignal.timeout(37_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`brain ${res.status}: ${body.error ?? 'no detail'}`);
  return body; // { answer, listen }: listen is false when the conversation is over
}
