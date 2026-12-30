import { Cache } from "../cache.js";
import { config } from "../config.js";
import { echoControl } from "../echo/control.js";
import { instant } from "../prom/client.js";
import type { EchoPartId, EchoStatus } from "../wire.js";

// The Echo Dot's page. The hub cannot reach the line and the brain, which listen
// on the box's loopback only, and it does not need to: a timer on the box writes
// what they answer to echo.prom (hosts/debian/echo-metrics) and node-exporter
// serves it like the backups' results.

const PARTS: EchoPartId[] = ["dot", "homeassistant", "line", "brain", "stt", "tts"];

/** The timer runs every 30 s and the file is scraped after that. */
const STALE_S = 180;

const cache = new Cache(5_000);

function duration(s: number): string {
  if (s < 120) return `${Math.round(s)} s`;
  return `${Math.round(s / 60)} min`;
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

async function assemble(): Promise<Omit<EchoStatus, "control">> {
  const rows = await instant(`{__name__=~"homelab_echo_.+",instance="homelab"}`);
  const value = (name: string, label?: string, is?: string): number | null => {
    const row = rows.find(
      (r) => r.labels.__name__ === `homelab_echo_${name}` && (label === undefined || r.labels[label] === is),
    );
    return row && Number.isFinite(row.value) ? row.value : null;
  };

  const checked = value("checked_timestamp_seconds");
  const stale = checked === null || Date.now() / 1000 - checked > STALE_S;
  const part = (id: EchoPartId) => {
    const up = value("part_up", "part", id);
    return stale || up === null ? null : up === 1;
  };
  const setting = (name: string, format: (v: number) => string) => {
    const v = value("setting", "name", name);
    return v === null ? undefined : format(v);
  };

  const ended = value("last_call_ended_timestamp_seconds");
  const lasted = value("last_call_duration_seconds");
  const from = setting("night_from_minutes", clock);
  const to = setting("night_to_minutes", clock);

  return {
    checkedAt: checked === null ? null : new Date(checked * 1000).toISOString(),
    stale,
    parts: Object.fromEntries(PARTS.map((id) => [id, part(id)])) as EchoStatus["parts"],
    inCall: !stale && value("in_call") === 1,
    callsToday: stale ? null : value("calls_today"),
    lastCall:
      ended === null
        ? null
        : { endedAt: new Date(ended * 1000).toISOString(), duration: lasted === null ? null : duration(lasted) },
    reminders: stale ? null : value("reminders"),
    settings: {
      quiet: setting("quiet_seconds", duration),
      question: setting("question_seconds", duration),
      work: setting("work_seconds", duration),
      historyCalls: setting("history_calls", String),
      historyMinutes: setting("history_minutes", (v) => `${v} min`),
      night: from && to ? `${from} to ${to}` : undefined,
    },
    links: config.echo,
  };
}

/** The metrics are cached; the control state is a small file and is read each
 *  time, so what was just saved shows at once. */
export async function echoStatus(): Promise<EchoStatus> {
  const [status, control] = await Promise.all([cache.get("echo", assemble), echoControl()]);
  return { ...status, control };
}
