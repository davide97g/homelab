import type { EchoPartId, EchoStatus } from "@wire";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useCallback, useState } from "react";
import { CardHeading, FieldLabel } from "@/components/primitives";
import { Button } from "@/components/ui/button";
import { usePoll } from "@/hooks/use-poll";
import { fetchEcho } from "@/lib/api";
import { sinceLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

const REPO = "https://github.com/davide97g/homelab/blob/main";
const SATELLITE = "assist_satellite.echo_dot_3_079005_assist_satellite";

/** The Echo Dot in one place: is it well, what can be said to it, what can be
 *  changed and where, and every page that belongs to it.
 *
 *  Read-only like the rest of the hub. The settings are changed by voice or in
 *  the file on the box, and this page shows the values in force. */
export function EchoPage() {
  const load = useCallback((signal: AbortSignal) => fetchEcho(signal), []);
  const { data, error } = usePoll<EchoStatus>(load, 10_000);

  if (!data) {
    return (
      <div className={cn("flex h-40 items-center justify-center text-sm", error ? "text-tone-bad" : "text-muted-foreground")}>
        {error ? `Could not read the Echo Dot: ${error}` : "Loading…"}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Hero data={data} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Phrases />
          <Links data={data} />
        </div>
        <div className="flex flex-col gap-4">
          <Chain data={data} />
          <Settings data={data} />
        </div>
      </div>

      <Troubles />
    </div>
  );
}

// --- state

const PART_NAME: Record<EchoPartId, string> = {
  dot: "The Dot",
  homeassistant: "Home Assistant",
  line: "The line",
  brain: "The brain",
  stt: "Parakeet",
  tts: "Piper",
};

type State = { ring: "off" | "call" | "bad"; title: string; detail: string };

/** One sentence, the most serious thing first. */
function stateOf(data: EchoStatus): State {
  const { parts } = data;
  if (data.checkedAt === null)
    return { ring: "off", title: "No news from the box", detail: "The echo-metrics timer has never reported." };
  if (data.stale)
    return { ring: "off", title: "No recent news", detail: `The last check was ${sinceLabel(data.checkedAt)} ago.` };
  if (!parts.dot)
    return { ring: "bad", title: "The Dot is not answering", detail: "Off, unplugged, or not on the Wi-Fi." };
  if (!parts.homeassistant)
    return { ring: "bad", title: "Home Assistant is down", detail: "The Dot hears you, but nobody picks up." };
  if (data.inCall) return { ring: "call", title: "On a call", detail: "Someone is talking to Claude right now." };
  if (!parts.line)
    return {
      ring: "off",
      title: "Listening, without voice calls",
      detail: "The line is down or switched off: “Hey Jarvis” gets the simpler assistant.",
    };
  const down = (["brain", "stt", "tts"] as const).filter((id) => parts[id] === false);
  if (down.length > 0)
    return {
      ring: "off",
      title: "Listening, with something missing",
      detail: `Not answering: ${down.map((id) => PART_NAME[id]).join(", ")}.`,
    };
  return { ring: "off", title: "Listening for “Hey Jarvis”", detail: "Every part is answering." };
}

function Hero({ data }: { data: EchoStatus }) {
  const state = stateOf(data);
  const last = data.lastCall;
  return (
    <section className="neu hero-glow grid items-center gap-6 p-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-9 sm:p-8">
      <Dot ring={state.ring} className="mx-auto w-40 sm:w-48" />
      <div className="min-w-0 space-y-6">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{state.title}</h2>
          <p className="text-muted-foreground text-sm">{state.detail}</p>
        </div>
        <dl className="flex flex-wrap gap-x-10 gap-y-4">
          <Figure label="Calls today" value={data.callsToday ?? "—"} />
          <Figure
            label="Last call"
            value={last ? `${sinceLabel(last.endedAt)} ago` : "—"}
            note={last?.duration ? `lasted ${last.duration}` : undefined}
          />
          <Figure label="Timers and reminders" value={data.reminders ?? "—"} note={data.reminders ? "waiting" : undefined} />
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <a href={data.links.homeAssistant} target="_blank" rel="noreferrer">
              Home Assistant <ArrowUpRight />
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={`${data.links.dot}/`} target="_blank" rel="noreferrer">
              Dot settings <ArrowUpRight />
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}

function Figure({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="tnum mt-1 text-xl font-semibold">
        {value}
        {note && <span className="text-muted-foreground ml-2 text-xs font-normal">{note}</span>}
      </dd>
    </div>
  );
}

/** The Dot from above: fabric edge, light ring, the four buttons. The ring is
 *  lit when the real one is. */
function Dot({ ring, className }: { ring: State["ring"]; className?: string }) {
  const light = ring === "call" ? "var(--chart-2)" : ring === "bad" ? "var(--tone-bad)" : null;
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <defs>
        <radialGradient id="echo-top" cx="42%" cy="34%" r="75%">
          <stop offset="0" stopColor="oklch(0.36 0 0)" />
          <stop offset="1" stopColor="oklch(0.22 0 0)" />
        </radialGradient>
        <pattern id="echo-fabric" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="4" fill="oklch(0.3 0 0)" />
          <circle cx="2" cy="2" r="1" fill="oklch(0.42 0 0)" />
        </pattern>
      </defs>
      {light && <circle cx="100" cy="100" r="86" fill="none" stroke={light} strokeWidth="16" opacity="0.16" />}
      <circle cx="100" cy="100" r="92" fill="url(#echo-fabric)" />
      <circle cx="100" cy="100" r="81" fill="oklch(0.17 0 0)" />
      <circle
        cx="100"
        cy="100"
        r="78"
        fill="none"
        stroke={light ?? "oklch(0.4 0 0)"}
        strokeWidth="5"
        className={cn(ring === "call" && "animate-pulse")}
      />
      <circle cx="100" cy="100" r="73" fill="url(#echo-top)" />
      <g stroke="oklch(0.72 0 0)" strokeWidth="3" strokeLinecap="round" fill="none">
        <path d="M100 47v14M93 54h14" />
        <path d="M93 146h14" />
        <circle cx="146" cy="100" r="5" />
        <circle cx="54" cy="100" r="7.5" />
        <path d="M49 105l10-10" />
      </g>
      {[
        [80, 80],
        [120, 80],
        [80, 120],
        [120, 120],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="oklch(0.12 0 0)" />
      ))}
    </svg>
  );
}

// --- what to say

const PHRASES: { about: string; note: string; say: string[] }[] = [
  {
    about: "Films and TV",
    note: "Finds the film, or the minute of a scene from its subtitles.",
    say: ["Metti il secondo Harry Potter", "Metti la scena in cui Hulk sbatte Loki per terra"],
  },
  {
    about: "Timers and reminders",
    note: "They ring after the call is over too.",
    say: ["Timer di dieci minuti per la pasta", "Ricordami alle sei di stendere"],
  },
  {
    about: "Shopping list",
    note: "The one in Home Assistant, so it is on the phone too.",
    say: ["Aggiungi il latte alla lista della spesa", "Cosa manca da comprare?"],
  },
  {
    about: "Climate",
    note: "The air conditioners, room by room.",
    say: ["Quanti gradi ci sono in salotto?", "Accendi il clima in camera a ventuno gradi"],
  },
  {
    about: "Homelab",
    note: "It also speaks first, for alerts and finished downloads.",
    say: ["Come sta il server?", "Quali servizi non rispondono?"],
  },
  {
    about: "Code",
    note: "Works on your GitHub projects and publishes only after your yes.",
    say: ["Nel progetto Tavolata, sistema il titolo della home", "Sì, pubblicalo"],
  },
  {
    about: "The call",
    note: "It remembers the last few calls. The Dot's button hangs up as well.",
    say: ["Tornando a quella cosa di prima…", "Chiudi la chiamata"],
  },
];

function Phrases() {
  return (
    <section className="neu p-5">
      <CardHeading title="What to say" subtitle="After “Hey Jarvis”, as on the phone." />
      <dl className="divide-border mt-3 divide-y">
        {PHRASES.map((p) => (
          <div key={p.about} className="grid gap-x-6 gap-y-1.5 py-3.5 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt>
              <span className="text-sm font-medium">{p.about}</span>
              <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{p.note}</p>
            </dt>
            <dd lang="it" className="space-y-1 text-[15px] leading-snug">
              {p.say.map((s) => (
                <p key={s}>“{s}”</p>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// --- the chain

const CHAIN: { id: EchoPartId; does: string; where: string }[] = [
  { id: "dot", does: "Hears “Hey Jarvis”, carries the voices.", where: "Echo Dot 3, own firmware" },
  { id: "homeassistant", does: "Is told about the wake word and places the call.", where: "container homeassistant" },
  { id: "line", does: "Answers, and joins the Dot to a Claude voice call.", where: "service jarvis-line" },
  { id: "brain", does: "Timers, reminders, scenes, climate, alerts.", where: "service jarvis-brain" },
  { id: "stt", does: "Speech to text, when the line is down.", where: "container wyoming-stt" },
  { id: "tts", does: "The voice of alerts and timers.", where: "container wyoming-tts" },
];

function Chain({ data }: { data: EchoStatus }) {
  return (
    <section className="neu p-5">
      <CardHeading
        title="How it works"
        subtitle={data.checkedAt ? `Checked ${sinceLabel(data.checkedAt)} ago` : "Not checked yet"}
      />
      <ol className="mt-5">
        {CHAIN.map((part, i) => {
          const up = data.parts[part.id];
          return (
            <li key={part.id} className="relative flex gap-3.5 pb-5 last:pb-0">
              {i < CHAIN.length - 1 && <span aria-hidden className="bg-border absolute top-4 bottom-0 left-[4.5px] w-px" />}
              <span
                aria-hidden
                className={cn(
                  "relative mt-1.5 size-2.5 shrink-0 rounded-full",
                  up === null ? "bg-tone-default" : up ? "bg-tone-good" : "bg-tone-bad",
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium">{PART_NAME[part.id]}</span>
                  <span className={cn("text-xs", up === false ? "text-tone-bad" : "text-muted-foreground")}>
                    {up === null ? "unknown" : up ? "answering" : "not answering"}
                  </span>
                </div>
                <p className="text-muted-foreground mt-0.5 text-[13px] leading-relaxed">{part.does}</p>
                <p className="text-muted-foreground font-mono text-[11px]">{part.where}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// --- settings

function Settings({ data }: { data: EchoStatus }) {
  const s = data.settings;
  const rows: [string, string | undefined][] = [
    ["Hangs up after silence", s.quiet],
    ["If it asked you something", s.question],
    ["While it is working, at most", s.work],
    ["Calls it remembers", s.historyCalls],
    ["From the last", s.historyMinutes],
    ["Does not speak first", s.night],
  ];
  return (
    <section className="neu flex flex-1 flex-col p-5">
      <CardHeading title="Settings in force" subtitle="Changes apply at once, no restart." />
      <dl className="divide-border mt-3 divide-y">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="tnum text-sm font-medium">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto space-y-2 pt-4">
        <FieldLabel>By voice, said as an order</FieldLabel>
        <p lang="it" className="text-[15px] leading-snug">
          “Modifica le impostazioni della linea, metti l'attesa in ascolto a quaranta secondi”
        </p>
        <FieldLabel className="pt-2">Or in the file on the box</FieldLabel>
        <Command text="nano ~/.local/state/jarvis-line/settings.json" />
        <FieldLabel className="pt-2">On the Dot's own page, at home only</FieldLabel>
        <ul className="-mx-2 grid sm:grid-cols-2">
          <LinkItem label="Wake word" note="engine and word" href={`${data.links.dot}/#/wake`} />
          <LinkItem label="Everything else" note="Wi-Fi, sound, lights" href={`${data.links.dot}/`} />
        </ul>
      </div>
    </section>
  );
}

// --- links

type LinkRow = { label: string; note: string; href: string };

function LinkItem({ label, note, href }: LinkRow) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="group/link hover:bg-muted focus-visible:ring-ring/50 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors outline-none focus-visible:ring-[3px]"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{label}</span>
          <span className="text-muted-foreground block truncate text-xs">{note}</span>
        </span>
        <ArrowUpRight className="text-muted-foreground group-hover/link:text-foreground size-4 shrink-0 transition-colors" />
      </a>
    </li>
  );
}

function Links({ data }: { data: EchoStatus }) {
  const ha = data.links.homeAssistant;
  const groups: { title: string; note?: string; links: LinkRow[] }[] = [
    {
      title: "Home Assistant",
      note: "at home, or with Tailscale",
      links: [
        { label: "Voice assistants", note: "language, voice, agent", href: `${ha}/config/voice-assistants/assistants` },
        { label: "The Dot's device", note: "volume, mute, do not disturb", href: `${ha}/config/integrations/integration/esphome` },
        { label: "JARVIS integration", note: "places the calls", href: `${ha}/config/integrations/integration/jarvis` },
        { label: "Shopping list", note: "the one you fill by voice", href: `${ha}/todo?entity_id=todo.shopping_list` },
        { label: "Activity", note: "when it woke and spoke", href: `${ha}/logbook?entity_id=${SATELLITE}` },
        { label: "Logs", note: "if a call does not start", href: `${ha}/config/logs` },
      ],
    },
    {
      title: "Documentation",
      links: [
        { label: "How it is built", note: "calls, memory, tools", href: `${REPO}/apps/home-assistant/CLAUDE-VOICE-AGENT.md` },
        { label: "Home Assistant setup", note: "from nothing", href: `${REPO}/apps/home-assistant/README.md` },
        { label: "The line", note: "Dot to Claude voice call", href: `${REPO}/apps/tv/jarvis-line/README.md` },
        { label: "The brain", note: "timers, alerts, climate", href: `${REPO}/apps/tv/jarvis-brain/README.md` },
        { label: "Rules of the voice session", note: "what Claude may do", href: `${REPO}/apps/tv/jarvis-line/CLAUDE.md` },
        { label: "Dot firmware", note: "echo-dot-assist", href: "https://github.com/Gamer92000/echo-dot-assist" },
      ],
    },
  ];
  return (
    <section className="neu p-5">
      <CardHeading title="Links" />
      <div className="mt-4 space-y-5">
        {groups.map((g) => (
          <div key={g.title}>
            <p className="text-xs font-medium">
              {g.title}
              {g.note && <span className="text-muted-foreground font-normal">, {g.note}</span>}
            </p>
            <ul className="-mx-2 mt-1 grid gap-x-4 sm:grid-cols-2">
              {g.links.map((l) => (
                <LinkItem key={l.label} {...l} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// --- when something is wrong

const TROUBLES: { when: string; then: string; command?: string }[] = [
  {
    when: "It does not wake up",
    then: "Say it closer, with the TV lower. Then look at the ring: red means the microphones are off, press the crossed-circle button.",
  },
  {
    when: "It wakes up but no call starts",
    then: "See what the line says while you try.",
    command: "journalctl --user -u jarvis-line -f",
  },
  {
    when: "Claude refuses what you ask by voice",
    then: "The session was not started by the service. This starts it properly, and ends a call in progress.",
    command: "tmux kill-session -t jarvis-line; sleep 1; systemctl --user restart jarvis-line",
  },
  {
    when: "Timers, alerts or climate do not work",
    then: "They live in the brain.",
    command: "journalctl --user -u jarvis-brain -f",
  },
  {
    when: "You want the simpler assistant for a while",
    then: "This turns voice calls off. Delete the file to have them back.",
    command: "touch ~/.local/state/jarvis-line/off",
  },
];

function Troubles() {
  return (
    <section className="neu p-5">
      <CardHeading title="When something is wrong" subtitle="Commands are for the mini PC." />
      <dl className="mt-4 grid gap-x-8 gap-y-6 md:grid-cols-2">
        {TROUBLES.map((t) => (
          <div key={t.when} className="min-w-0">
            <dt className="text-sm font-medium">{t.when}</dt>
            <dd className="mt-1 space-y-2">
              <p className="text-muted-foreground text-[13px] leading-relaxed">{t.then}</p>
              {t.command && <Command text={t.command} />}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Without a clipboard (plain http) the text can still be selected.
    }
  }
  return (
    <div className="neu-inset flex items-center gap-2 py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 flex-1 font-mono text-[12px] leading-relaxed [overflow-wrap:anywhere]">{text}</code>
      <Button variant="ghost" size="icon-sm" onClick={copy} aria-label={copied ? "Copied" : "Copy the command"}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
