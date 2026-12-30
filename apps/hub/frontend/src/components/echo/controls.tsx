import { type Frame, frames, isLook, type Look, MOMENTS, type MomentId, parseDesign, type Speed, STYLES } from "@patterns";
import type { ActionResult, EchoChange, EchoControl, EchoLook } from "@wire";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dot, RingLight } from "@/components/echo/ring";
import { CardHeading, Segmented } from "@/components/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { runAction } from "@/lib/api";
import { cn } from "@/lib/utils";

const RAINBOW: Look = { style: "rainbow", colours: [], speed: 2 };
const SWATCHES = ["ff2d2d", "ff8a00", "ffd400", "2ee66b", "00d5ff", "2f6bff", "9b4dff", "ff3fb4", "ffffff"];

/** What a look puts on the ring. Null for Amazon's own, which only the Dot has. */
export function lookFrames(look: EchoLook | undefined, designs: Record<string, string>): Frame[] | null {
  if (!look) return null;
  if (isLook(look)) return frames(look);
  const text = "name" in look ? designs[look.name] : undefined;
  return text ? parseDesign(text) : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Sends one change and remembers how it went, for the line beside the button. */
function useSave(onSaved: () => void) {
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Pick<ActionResult, "ok" | "message"> | null>(null);
  useEffect(() => {
    if (!result?.ok) return;
    const id = setTimeout(() => setResult(null), 4000);
    return () => clearTimeout(id);
  }, [result]);

  async function send(action: "echo.change" | "echo.pair", change?: EchoChange): Promise<boolean> {
    setSaving(true);
    setResult(null);
    try {
      const done = await runAction({ action, target: change && JSON.stringify(change), key: crypto.randomUUID() });
      setResult(done);
      onSaved();
      return done.ok;
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { saving, result, send };
}

function SaveRow({
  dirty,
  disabled,
  save,
  onSave,
  onReset,
  hint,
}: {
  dirty: boolean;
  disabled?: boolean;
  save: ReturnType<typeof useSave>;
  onSave: () => void;
  onReset: () => void;
  hint?: string;
}) {
  const { saving, result } = save;
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
      <Button onClick={onSave} disabled={!dirty || saving || disabled}>
        {saving && <Loader2 className="animate-spin" />}
        {saving ? "Saving" : "Save"}
      </Button>
      {dirty && !saving && (
        <Button variant="ghost" onClick={onReset}>
          Undo
        </Button>
      )}
      <p role="status" className={cn("text-xs", result && !result.ok ? "text-tone-bad" : "text-muted-foreground")}>
        {result ? (result.ok ? "Saved" : result.message) : dirty ? hint : null}
      </p>
    </div>
  );
}

// --- the button that has to be pressed once

export function Pairing({ control, onChanged }: { control: EchoControl; onChanged: () => void }) {
  const save = useSave(onChanged);
  if (control.approved || !control.reachable || control.stale) return null;
  const waiting = control.pairing === "waiting";
  return (
    <section className="neu flex flex-wrap items-center gap-x-8 gap-y-4 p-5">
      <div className="min-w-0 flex-1 basis-72 space-y-1" role="status">
        <h3 className="text-base font-semibold">
          {waiting ? "Now press the button with the dot, on the Echo" : "Connect this page to the Dot"}
        </h3>
        <p className="text-muted-foreground text-sm">
          {waiting
            ? "The ring is asking for it. You have a minute."
            : "Needed once, to change its lights and sound from here. You press a button on the Dot to agree."}
        </p>
        {!waiting && (control.pairing || save.result?.ok === false) && (
          <p className="text-tone-bad text-sm">Not connected: {control.pairing ?? save.result?.message}.</p>
        )}
      </div>
      <Button onClick={() => save.send("echo.pair")} disabled={waiting || save.saving}>
        {(waiting || save.saving) && <Loader2 className="animate-spin" />}
        {waiting ? "Waiting" : "Connect"}
      </Button>
    </section>
  );
}

// --- light ring

type Looks = Partial<Record<MomentId, EchoLook>>;

export function Lights({ control, onChanged }: { control: EchoControl; onChanged: () => void }) {
  const [draft, setDraft] = useState<Looks>({});
  const [moment, setMoment] = useState<MomentId>("call");
  const save = useSave(onChanged);

  // Before the Dot has agreed nothing is known, and the editor still works as a preview.
  const moments = MOMENTS.filter((m) => !control.approved || control.looks[m.id] !== undefined);
  const current = moments.find((m) => m.id === moment) ?? moments[0];
  const looks: Looks = { ...control.looks, ...draft };
  const look: EchoLook = current && looks[current.id] !== undefined ? (looks[current.id] as EchoLook) : RAINBOW;
  const mine = isLook(look) ? look : null;
  const ring = useMemo(() => lookFrames(look, control.designs), [JSON.stringify(look), control.designs]);
  const changed = Object.fromEntries(Object.entries(draft).filter(([id, l]) => !same(l, control.looks[id as MomentId]))) as Looks;
  const everywhere = moments.every((m) => same(looks[m.id], look));

  if (!current) return null;
  const set = (next: EchoLook) => setDraft({ ...draft, [current.id]: next });

  function pick(style: (typeof STYLES)[number]) {
    const colours = Array.from({ length: style.colours }, (_, i) => mine?.colours[i] ?? ["9b4dff", "00d5ff"][i]!);
    set({ style: style.id, colours, speed: mine?.speed ?? 2 });
  }

  return (
    <section className="neu p-5">
      <CardHeading title="Light ring" subtitle="What it shows, moment by moment." />
      <div className="mt-5 grid items-center gap-x-10 gap-y-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="text-center">
          <Dot frames={ring} className="mx-auto w-52 lg:w-60" />
          <p className="text-muted-foreground mt-2 min-h-4 text-xs">{look === null ? "Amazon's lights play only on the Dot" : null}</p>
        </div>

        <div className="min-w-0 space-y-5">
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <Segmented<MomentId>
              label="Moment"
              value={current.id}
              onChange={setMoment}
              options={moments.map((m) => ({ value: m.id, label: m.label }))}
              className="w-max"
            />
          </div>

          <div role="group" aria-label="Pattern" className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
            {STYLES.map((s) => (
              <Tile
                key={s.id}
                label={s.label}
                on={mine?.style === s.id}
                look={mine?.style === s.id ? mine : { style: s.id, colours: ["9b4dff", "00d5ff"].slice(0, s.colours), speed: 2 }}
                designs={control.designs}
                onClick={() => pick(s)}
              />
            ))}
            {Object.keys(control.designs).map((name) => (
              <Tile
                key={name}
                label={name}
                note="your design"
                on={same(look, { name })}
                look={{ name }}
                designs={control.designs}
                onClick={() => set({ name })}
              />
            ))}
            <Tile label="Amazon's" on={look === null} look={null} designs={control.designs} onClick={() => set(null)} />
          </div>

          {mine?.colours.map((colour, i) => (
            <Colour
              key={i}
              label={mine.colours.length > 1 ? (i === 0 ? "First colour" : "Second colour") : "Colour"}
              value={colour}
              onChange={(next) => set({ ...mine, colours: mine.colours.map((c, j) => (j === i ? next : c)) })}
            />
          ))}

          {mine && mine.style !== "solid" && (
            <Row label="Speed">
              <Segmented
                label="Speed"
                value={String(mine.speed)}
                onChange={(v) => set({ ...mine, speed: Number(v) as Speed })}
                options={[
                  { value: "1", label: "Slow" },
                  { value: "2", label: "Normal" },
                  { value: "3", label: "Fast" },
                ]}
              />
            </Row>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SaveRow
              dirty={Object.keys(changed).length > 0}
              disabled={!control.approved}
              save={save}
              hint={control.approved ? "The ring goes dark for a moment while it changes" : "Connect the Dot to save"}
              onReset={() => setDraft({})}
              onSave={async () => {
                if (await save.send("echo.change", { looks: changed })) setDraft({});
              }}
            />
            {!everywhere && (
              <Button variant="outline" onClick={() => setDraft(Object.fromEntries(moments.map((m) => [m.id, look])))}>
                Use for every moment
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Tile({
  label,
  note,
  on,
  look,
  designs,
  onClick,
}: {
  label: string;
  note?: string;
  on: boolean;
  look: EchoLook;
  designs: Record<string, string>;
  onClick: () => void;
}) {
  const ring = useMemo(() => lookFrames(look, designs), [JSON.stringify(look), designs]);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "focus-visible:ring-ring/50 flex min-w-0 flex-col items-center gap-1.5 rounded-xl border px-1 py-2.5 transition-colors outline-none focus-visible:ring-[3px]",
        on ? "border-foreground bg-muted" : "border-border hover:bg-muted",
      )}
    >
      <svg viewBox="8 8 184 184" className="size-11" aria-hidden>
        <circle cx="100" cy="100" r="90" fill="oklch(0.2 0 0)" />
        {ring ? (
          <RingLight frames={ring} width={18} glow={false} />
        ) : (
          <circle cx="100" cy="100" r="78" fill="none" stroke="oklch(0.42 0 0)" strokeWidth="18" />
        )}
      </svg>
      <span className="max-w-full truncate text-xs font-medium">{label}</span>
      {note && <span className="text-muted-foreground -mt-1 text-[11px]">{note}</span>}
    </button>
  );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (next: string) => void }) {
  return (
    <Row label={label}>
      <div className="flex flex-wrap items-center gap-1.5">
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`#${c}`}
            aria-pressed={c === value}
            onClick={() => onChange(c)}
            style={{ backgroundColor: `#${c}` }}
            className={cn(
              "focus-visible:ring-ring/50 border-foreground/15 size-7 rounded-full border outline-none focus-visible:ring-[3px]",
              c === value && "ring-foreground ring-offset-card ring-2 ring-offset-2",
            )}
          />
        ))}
        <label className="border-border hover:bg-muted ml-1 flex h-8 cursor-pointer items-center gap-2 rounded-full border pr-3 pl-1.5 text-xs font-medium">
          <input
            type="color"
            value={`#${value}`}
            onChange={(e) => onChange(e.target.value.slice(1).toLowerCase())}
            className="size-5 cursor-pointer appearance-none rounded-full border-0 bg-transparent p-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
          />
          Any colour
        </label>
      </div>
    </Row>
  );
}

function Row({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
      </div>
      {children}
    </div>
  );
}

// --- sound and light

export function Sound({ control, onChanged }: { control: EchoControl; onChanged: () => void }) {
  const [draft, setDraft] = useState<Record<string, number>>({});
  const save = useSave(onChanged);
  if (!control.approved || Object.keys(control.dot).length === 0) return null;
  const value = (name: string) => draft[name] ?? control.dot[name] ?? 0;
  const set = (name: string, next: number) => setDraft({ ...draft, [name]: next });
  const changed = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== control.dot[k]));

  return (
    <section className="neu p-5">
      <CardHeading title="Sound and light" subtitle="Of the Dot itself." />
      <div className="mt-4 space-y-4">
        <Slider label="Volume" value={value("volume")} min={0} onChange={(v) => set("volume", v)} />
        <Slider label="Ring brightness" value={value("led_brightness")} min={1} onChange={(v) => set("led_brightness", v)} />
        <Row label="Sound when it wakes">
          <Segmented
            label="Sound when it wakes"
            value={String(value("wake_sound"))}
            onChange={(v) => set("wake_sound", Number(v))}
            options={[
              { value: "0", label: "Off" },
              { value: "1", label: "On" },
              { value: "2", label: "Automatic" },
            ]}
          />
        </Row>
        <Row label="Do not disturb" note="No spoken alerts, no incoming calls">
          <Segmented
            label="Do not disturb"
            value={String(value("do_not_disturb"))}
            onChange={(v) => set("do_not_disturb", Number(v))}
            options={[
              { value: "0", label: "Off" },
              { value: "1", label: "On" },
            ]}
          />
        </Row>
        <SaveRow
          dirty={Object.keys(changed).length > 0}
          save={save}
          onReset={() => setDraft({})}
          onSave={async () => {
            if (await save.send("echo.change", { dot: changed })) setDraft({});
          }}
        />
      </div>
    </section>
  );
}

function Slider({ label, value, min, onChange }: { label: string; value: number; min: number; onChange: (next: number) => void }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-sm font-medium">
        {label}
        <span className="tnum text-muted-foreground font-normal">{value}%</span>
      </span>
      <input
        type="range"
        min={min}
        max={100}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-foreground mt-1.5 h-6 w-full cursor-pointer"
      />
    </label>
  );
}

// --- the call

const WAITS: { id: string; label: string; note?: string; unit: string; per: number; min: number; max: number }[] = [
  { id: "quiet_seconds", label: "Hangs up after silence", unit: "sec", per: 1, min: 5, max: 600 },
  { id: "question_seconds", label: "If it asked you something", unit: "sec", per: 1, min: 5, max: 1200 },
  { id: "work_seconds", label: "While it is working, at most", unit: "min", per: 60, min: 1, max: 60 },
  { id: "history_calls", label: "Calls it remembers", unit: "calls", per: 1, min: 1, max: 20 },
  { id: "history_minutes", label: "From the last", unit: "min", per: 1, min: 5, max: 1440 },
];

export function CallSettings({ control, onChanged }: { control: EchoControl; onChanged: () => void }) {
  // Text while it is typed: an emptied field is not a zero.
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [night, setNight] = useState<[string, string] | null>(null);
  const save = useSave(onChanged);

  const shown = (w: (typeof WAITS)[number]) => draft[w.id] ?? String(Math.round(((control.waits[w.id] ?? 0) / w.per) * 10) / 10);
  const good = (w: (typeof WAITS)[number], text: string) => /^\d+$/.test(text) && Number(text) >= w.min && Number(text) <= w.max;
  const touched = WAITS.filter((w) => draft[w.id] !== undefined && Number(draft[w.id]) * w.per !== control.waits[w.id]);
  const bad = touched.find((w) => !good(w, draft[w.id]!));
  const hours = night ?? control.night;
  const nightChanged = night !== null && !same(night, control.night);

  return (
    <section className="neu p-5">
      <CardHeading title="Voice call" subtitle="Changes apply at once, also to a call in progress." />
      <div className="mt-4 space-y-3">
        {WAITS.map((w) => (
          <label key={w.id} className="flex items-center justify-between gap-4 text-sm font-medium">
            {w.label}
            <span className="flex shrink-0 items-center gap-2">
              <Input
                inputMode="numeric"
                value={shown(w)}
                aria-invalid={draft[w.id] !== undefined && !good(w, draft[w.id]!)}
                onChange={(e) => setDraft({ ...draft, [w.id]: e.target.value.trim() })}
                className="tnum h-9 w-18 text-right"
              />
              <span className="text-muted-foreground w-8 text-xs font-normal">{w.unit}</span>
            </span>
          </label>
        ))}
        <Row label="Does not speak first" note="Alerts and reminders wait. Timers ring anyway.">
          <span className="flex items-center gap-2">
            {([0, 1] as const).map((i) => (
              <Input
                key={i}
                type="time"
                aria-label={i === 0 ? "Quiet from" : "Quiet until"}
                value={hours[i]}
                onChange={(e) => e.target.value && setNight(i === 0 ? [e.target.value, hours[1]] : [hours[0], e.target.value])}
                className="tnum h-9 w-auto"
              />
            ))}
          </span>
        </Row>
        <SaveRow
          dirty={touched.length > 0 || nightChanged}
          disabled={bad !== undefined}
          save={save}
          hint={bad && `${bad.label}: from ${bad.min} to ${bad.max} ${bad.unit}`}
          onReset={() => {
            setDraft({});
            setNight(null);
          }}
          onSave={async () => {
            const waits = Object.fromEntries(touched.map((w) => [w.id, Number(draft[w.id]) * w.per]));
            const change: EchoChange = { ...(touched.length > 0 && { waits }), ...(nightChanged && { night: hours }) };
            if (await save.send("echo.change", change)) {
              setDraft({});
              setNight(null);
            }
          }}
        />
      </div>
    </section>
  );
}

// --- voices

export function Voices({ homeAssistant }: { homeAssistant: string }) {
  return (
    <section className="neu p-5">
      <CardHeading title="Voices" subtitle="Neither can be changed from this page." />
      <dl className="divide-border mt-2 divide-y">
        <div className="py-3">
          <dt className="text-sm font-medium">Claude, in a call</dt>
          <dd className="text-muted-foreground mt-1 space-y-2 text-[13px] leading-relaxed">
            <p>
              Claude Code has no setting for it. The Claude app lets you pick a voice for your account, under Settings, in the
              voice section. Whether these calls follow it is not documented: pick one, then call and listen.
            </p>
            <Button asChild variant="outline" size="sm">
              <a href="https://claude.ai/settings/capabilities" target="_blank" rel="noreferrer">
                Claude settings <ArrowUpRight />
              </a>
            </Button>
          </dd>
        </div>
        <div className="pt-3">
          <dt className="text-sm font-medium">Alerts and timers</dt>
          <dd className="text-muted-foreground mt-1 space-y-2 text-[13px] leading-relaxed">
            <p>Piper, on the mini PC. The voice is chosen in Home Assistant, inside the assistant the Dot uses.</p>
            <Button asChild variant="outline" size="sm">
              <a href={`${homeAssistant}/config/voice-assistants/assistants`} target="_blank" rel="noreferrer">
                Home Assistant <ArrowUpRight />
              </a>
            </Button>
          </dd>
        </div>
      </dl>
    </section>
  );
}

