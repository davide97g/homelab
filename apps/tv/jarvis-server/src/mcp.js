/**
 * The tools JARVIS' brain may use, over MCP (streamable HTTP, stateless, plain JSON).
 *
 * Only what a tool server needs: initialize, tools/list, tools/call. Loopback only: the
 * one client is Claude Code on this box (apps/tv/jarvis-brain).
 */
const TOOLS = [
  {
    name: 'play_media',
    description:
      'Cerca un film o una serie nella libreria Jellyfin e lo fa partire subito ' +
      'sulla TV del salotto. Usa questo quando Davide chiede di mettere, far ' +
      'partire, guardare o aprire qualcosa.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Il titolo cercato, come lo ha detto Davide. Es. "harry potter".',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_media',
    description:
      'Cerca nella libreria Jellyfin senza far partire niente. Usa questo quando ' +
      'Davide chiede cosa c\'è, se un titolo è disponibile, o quali film ci sono.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'tv_key',
    description:
      'Preme un tasto sul telecomando della TV. Usa questo per il volume ' +
      '(volume_up, volume_down, mute), per navigare (up, down, left, right, ok, ' +
      'back, home) o per aprire il menu (options). Il volume agisce sulla ' +
      'soundbar Bose. Per alzare di parecchio, chiamalo più volte.',
    inputSchema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          enum: ['volume_up', 'volume_down', 'mute', 'up', 'down', 'left', 'right',
                 'ok', 'back', 'home', 'options'],
        },
        repeat: { type: 'integer', description: 'Quante volte premerlo (1-10). Default 1.' },
      },
      required: ['key'],
    },
  },
  {
    name: 'control_playback',
    description:
      'Comanda la riproduzione già in corso sulla TV: pausa, riprendi, ferma, ' +
      'prossimo, precedente.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pause', 'resume', 'stop', 'next', 'previous'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'homelab_status',
    description: 'Legge adesso lo stato del homelab: CPU, RAM, uptime e quali servizi rispondono.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

async function callTool(handlers, { name, arguments: args = {} }) {
  let result;
  try {
    console.log('tool:', name, args);
    result = Object.hasOwn(handlers, name)
      ? await handlers[name](args)
      : { ok: false, error: 'strumento sconosciuto' };
  } catch (err) {
    console.error('tool failed:', err);
    result = { ok: false, error: String(err.message || err) };
  }
  return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result?.ok === false };
}

export function mountMcp(app, handlers) {
  app.post('/mcp', async (req, res) => {
    // A web page can reach loopback too, but only with an Origin header.
    if (!LOOPBACK.has(req.socket.remoteAddress) || req.headers.origin) return res.sendStatus(403);
    const { id, method, params } = req.body ?? {};
    if (id === undefined) return res.sendStatus(202); // a notification
    const reply = (result) => res.json({ jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'jarvis-server', version: '0.1.0' },
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'tools/call':
        return reply(await callTool(handlers, params ?? {}));
      default:
        return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } });
    }
  });
  app.all('/mcp', (_req, res) => res.sendStatus(405));
}
