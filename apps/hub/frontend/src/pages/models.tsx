import type { Tone } from "@wire";
import { Check, Eye, X } from "lucide-react";
import { useMemo, useState } from "react";
import { CardHeading, FieldLabel, Segmented, TONE_BG, TONE_TEXT } from "@/components/primitives";
import {
  ARCHIVE,
  cheapestFor,
  fit,
  HARDWARE,
  kvGB,
  MODELS,
  type OpenModel,
  type Precision,
  PRECISIONS,
  USE_CASES,
  weightsGB,
} from "@/lib/open-models";
import { cn } from "@/lib/utils";

/** The open-weight archive on the NAS: what is there, and what it would take
 *  to run each of it.
 *
 *  Static on purpose (see lib/open-models.ts). The live question on this page
 *  is not "is it there" — it is, sha256-checked, and nothing writes to it — but
 *  "which machine would I need for this", which is arithmetic over the files'
 *  own numbers. So the page is a calculator, not a poll. */
export function ModelsPage() {
  const [selected, setSelected] = useState<string>(MODELS[1].id);
  const model = MODELS.find((m) => m.id === selected) ?? MODELS[0];

  return (
    <div className="space-y-6">
      <ArchiveSummary />

      <section className="space-y-2">
        <FieldLabel>On the NAS</FieldLabel>
        <ArchiveList selected={selected} onSelect={setSelected} />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <ModelDetail model={model} />
        <RunMatrix model={model} />
      </section>

      <section className="space-y-2">
        <FieldLabel>What it takes</FieldLabel>
        <UseCaseGrid onSelect={setSelected} />
      </section>

      <section className="space-y-2">
        <FieldLabel>How they compare</FieldLabel>
        <Benchmarks />
      </section>

      <Method />
    </div>
  );
}

function gb(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 2)} TB`;
  if (n >= 100) return `${Math.round(n)} GB`;
  return `${n.toFixed(n >= 10 ? 0 : 1)} GB`;
}

function params(n: number): string {
  return `${n >= 100 ? Math.round(n) : n}B`;
}

function ctx(k: number): string {
  return k >= 1000 ? `${Math.round(k / 1024)}M` : `${k}K`;
}

function speedTone(tokS: number): Tone {
  if (tokS >= 50) return "good";
  if (tokS >= 20) return "accent";
  if (tokS >= 5) return "warn";
  return "bad";
}

function ArchiveSummary() {
  const total = MODELS.reduce((s, m) => s + m.diskGB, 0);
  const finished = new Date(ARCHIVE.finishedAt);
  return (
    <section className="neu hero-glow space-y-3 p-5">
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
        <div className="flex items-baseline gap-2">
          <span className="tnum text-[30px] leading-none font-semibold">{MODELS.length}</span>
          <span className="text-muted-foreground text-sm">open-weight models</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="tnum text-[30px] leading-none font-semibold">{gb(total)}</span>
          <span className="text-muted-foreground text-sm">of original weights</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="bg-tone-good size-2 rounded-full" />
          <span>Complete, every file sha256-checked</span>
        </div>
      </div>
      <p className="text-muted-foreground max-w-3xl text-[13px] leading-relaxed">
        The Hugging Face repos as published, pinned to a commit, in <code className="font-mono">{ARCHIVE.path}</code>.
        Finished {finished.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. This is an archive:
        the NAS has 15 GB of RAM and no GPU, so none of these run there. The rest of the page is what running them
        would take.
      </p>
    </section>
  );
}

function ArchiveList({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const largest = Math.max(...MODELS.map((m) => m.diskGB));
  return (
    <div className="neu overflow-x-auto p-2">
      <table className="w-full min-w-[760px] text-[13px]">
        <thead>
          <tr className="text-muted-foreground text-left text-[11px]">
            <th className="px-3 py-2 font-medium">Model</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 text-right font-medium">Active</th>
            <th className="w-[26%] px-3 py-2 font-medium">On disk</th>
            <th className="px-3 py-2 font-medium">Format</th>
            <th className="px-3 py-2 text-right font-medium">Context</th>
            <th className="px-3 py-2 font-medium">Licence</th>
          </tr>
        </thead>
        <tbody>
          {MODELS.map((m) => {
            const on = m.id === selected;
            return (
              <tr
                key={m.id}
                onClick={() => onSelect(m.id)}
                className={cn(
                  "cursor-pointer rounded-lg transition-colors",
                  on ? "bg-chip" : "hover:bg-muted/50",
                )}
                aria-selected={on}
              >
                <td className="rounded-l-lg px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium whitespace-nowrap">{m.repo.split("/")[1]}</span>
                    {m.vision && <Eye className="text-muted-foreground size-3.5" aria-label="reads images" />}
                    {m.measured && (
                      <span className="bg-tone-good/15 text-tone-good rounded px-1.5 py-px text-[10px] font-medium whitespace-nowrap">
                        running on the box
                      </span>
                    )}
                  </div>
                  <div className="text-muted-foreground text-[11px]">{m.maker}</div>
                </td>
                <td className="tnum px-3 py-2.5 text-right">{params(m.totalB)}</td>
                <td className="tnum px-3 py-2.5 text-right">{params(m.activeB)}</td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <div className="neu-inset h-1.5 flex-1 overflow-hidden rounded-full">
                      <div className="bg-chart-2 h-full rounded-full" style={{ width: `${(m.diskGB / largest) * 100}%` }} />
                    </div>
                    <span className="tnum w-14 text-right">{gb(m.diskGB)}</span>
                  </div>
                </td>
                <td className="text-muted-foreground px-3 py-2.5">{m.format.split(" (")[0]}</td>
                <td className="tnum px-3 py-2.5 text-right">{ctx(m.contextK)}</td>
                <td className="text-muted-foreground rounded-r-lg px-3 py-2.5">{m.license}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Spec({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span>{children}</span>
    </div>
  );
}

function ModelDetail({ model }: { model: OpenModel }) {
  return (
    <div className="neu space-y-4 p-5">
      <CardHeading
        title={model.repo.split("/")[1]}
        subtitle={`${model.maker} · ${model.repo} @ ${model.commit}`}
      />
      <div className="grid gap-2">
        <Spec label="Parameters">
          <span className="tnum">
            {params(model.totalB)} total, {params(model.activeB)} per token
          </span>
          {model.paramsNote && <span className="text-muted-foreground block text-[12px]">{model.paramsNote}</span>}
        </Spec>
        <Spec label="Architecture">{model.architecture}</Spec>
        <Spec label="Weights">
          {model.format}, <span className="tnum">{gb(model.diskGB)}</span>
        </Spec>
        <Spec label="Context">
          {ctx(model.contextK)} tokens{model.contextNote && <span className="text-muted-foreground"> — {model.contextNote}</span>}
        </Spec>
        <Spec label="KV cache">
          <span className="tnum">
            {model.kvKiB} KiB a token · {gb(kvGB(model, 128))} at 128K · {gb(kvGB(model, 1024))} at 1M
          </span>
          <span className="text-muted-foreground block text-[12px]">{model.kvNote}</span>
        </Spec>
        <Spec label="Input">{model.vision ? "Text and images" : "Text only"}</Spec>
        <Spec label="Runs on">{model.engines}</Spec>
        <Spec label="Licence">{model.license}</Spec>
      </div>

      {model.officialHardware && (
        <div className="neu-inset rounded-lg p-3 text-[13px]">
          <FieldLabel>The model card asks for</FieldLabel>
          <p className="mt-1">{model.officialHardware}</p>
        </div>
      )}
      {model.measured && (
        <div className="neu-inset rounded-lg p-3 text-[13px]">
          <FieldLabel>Measured here</FieldLabel>
          <p className="mt-1">
            <span className="tnum font-semibold">{model.measured.tokS} tok/s</span> on the box — {model.measured.note}
          </p>
        </div>
      )}

      <ul className="text-muted-foreground list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed">
        {model.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

const CONTEXTS = [
  { value: "32", label: "32K" },
  { value: "128", label: "128K" },
  { value: "1024", label: "1M" },
] as const;

function RunMatrix({ model }: { model: OpenModel }) {
  const [precision, setPrecision] = useState<Precision>("q4");
  const [context, setContext] = useState<(typeof CONTEXTS)[number]["value"]>("32");
  const contextK = Number(context);
  const rows = useMemo(() => HARDWARE.map((hw) => ({ hw, f: fit(model, hw, precision, contextK) })), [model, precision, contextK]);
  const weights = weightsGB(model, precision);
  const kv = kvGB(model, Math.min(contextK, model.contextK));
  const hint = PRECISIONS.find((p) => p.value === precision)?.hint;

  return (
    <div className="neu space-y-4 p-5">
      <CardHeading
        title="Where it would run"
        subtitle={`${gb(weights)} of weights + ${gb(kv)} of KV cache at ${ctx(contextK)}`}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Precision>
          label="Precision"
          options={PRECISIONS.map((p) => ({ value: p.value, label: p.label }))}
          value={precision}
          onChange={setPrecision}
        />
        <Segmented<(typeof CONTEXTS)[number]["value"]> label="Context" options={CONTEXTS} value={context} onChange={setContext} />
      </div>
      {hint && <p className="text-muted-foreground text-[12px]">{hint}</p>}
      {contextK > model.contextK && (
        <p className="text-tone-warn text-[12px]">
          This model reads {ctx(model.contextK)} natively; longer needs YaRN scaling.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-[13px]">
          <thead>
            <tr className="text-muted-foreground text-left text-[11px]">
              <th className="py-2 pr-3 font-medium">Hardware</th>
              <th className="px-3 py-2 font-medium">Memory</th>
              <th className="px-3 py-2 text-right font-medium">Fits</th>
              <th className="py-2 pl-3 text-right font-medium">Speed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ hw, f }) => {
              const share = Math.min(1, f.needGB / hw.memGB);
              return (
                <tr key={hw.id} className="border-border/60 border-t">
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{hw.name}</span>
                      {hw.ours && <span className="bg-chip rounded px-1.5 py-px text-[10px]">ours</span>}
                    </div>
                    <div className="text-muted-foreground text-[11px]">{hw.detail}</div>
                  </td>
                  <td className="w-[28%] px-3 py-2.5">
                    <div className="neu-inset h-1.5 overflow-hidden rounded-full">
                      <div
                        className={cn("h-full rounded-full", f.fits ? TONE_BG.accent : TONE_BG.bad)}
                        style={{ width: `${share * 100}%` }}
                      />
                    </div>
                    <div className="text-muted-foreground tnum mt-1 text-[11px]">
                      {gb(f.needGB)} of {gb(hw.memGB)}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {f.fits ? (
                      <Check className="text-tone-good ml-auto size-4" aria-label="fits" />
                    ) : (
                      <X className="text-tone-bad ml-auto size-4" aria-label="does not fit" />
                    )}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    {f.fits ? (
                      <span className={cn("tnum font-semibold whitespace-nowrap", TONE_TEXT[speedTone(f.tokS)])}>
                        {f.measured ? "" : "~"}
                        {Math.round(f.tokS)} tok/s
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {f.fits && (f.measured || f.slowFormat) && (
                      <div className="text-muted-foreground text-[10.5px]">
                        {f.measured ? "measured" : "NVFP4 emulated, slower"}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SpeedLegend />
    </div>
  );
}

function SpeedLegend() {
  const items: { tone: Tone; label: string }[] = [
    { tone: "good", label: "50+ agent loops" },
    { tone: "accent", label: "20+ chat" },
    { tone: "warn", label: "5+ usable" },
    { tone: "bad", label: "under 5" },
  ];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className={cn("size-2 rounded-full", TONE_BG[i.tone])} />
          <span className="text-muted-foreground">{i.label} tok/s</span>
        </span>
      ))}
    </div>
  );
}

function UseCaseGrid({ onSelect }: { onSelect: (id: string) => void }) {
  return (
    <div className="neu space-y-3 p-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[880px] text-[13px]">
          <thead>
            <tr className="text-left align-bottom">
              <th className="text-muted-foreground px-3 py-2 text-[11px] font-medium">Cheapest machine that does it</th>
              {USE_CASES.map((u) => (
                <th key={u.id} className="px-3 py-2 font-medium">
                  <div>{u.name}</div>
                  <div className="text-muted-foreground text-[11px] font-normal">
                    {PRECISIONS.find((p) => p.value === u.precision)?.label}, {ctx(u.contextK)}, {u.minTokS}+ tok/s
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.id} className="border-border/60 border-t">
                <td className="px-3 py-2.5">
                  <button type="button" className="font-medium hover:underline" onClick={() => onSelect(m.id)}>
                    {m.repo.split("/")[1]}
                  </button>
                </td>
                {USE_CASES.map((u) => {
                  const best = cheapestFor(m, u);
                  return (
                    <td key={u.id} className="px-3 py-2.5">
                      {best ? (
                        <div>
                          <div className={cn(best.hw.ours && "text-tone-good font-medium")}>{best.hw.name}</div>
                          <div className="text-muted-foreground tnum text-[11px]">
                            {best.fit.measured ? "" : "~"}
                            {Math.round(best.fit.tokS)} tok/s · {gb(best.fit.needGB)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">none of these</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground px-3 pb-2 text-[12px] leading-relaxed">
        {USE_CASES.map((u) => `${u.name}: ${u.what}.`).join(" ")} Green is hardware we already own. A coding agent also
        waits on prefill, which is compute-bound: the box reads prompts at ~175 tok/s, so a 100K-token repo takes ~10
        minutes before the first word.
      </p>
    </div>
  );
}

// From the Inkling 2 Small model card (Thinking Machines' own table, so read it
// as one vendor's numbers). The four archived models it covers, plus a closed
// model for scale.
const BENCH_COLUMNS = ["Inkling 2 Small", "GLM-5.3-Flash", "DeepSeek-V4.1-Flash-1017", "GLM-5.3", "Claude Haiku 5.5"];
const BENCH_ROWS: { name: string; what: string; values: (number | null)[]; unit?: "%" }[] = [
  { name: "AA Index v5.0", what: "overall", values: [30.6, 27.8, 32.6, 31.7, 36.5] },
  { name: "DeepSWE v1.1", what: "coding agent", values: [72.1, 63.4, 77.0, 69.0, 59.9], unit: "%" },
  { name: "Vibe Code Bench v1.1", what: "build an app", values: [81.6, 30.8, 87.7, 78.1, 90.4], unit: "%" },
  { name: "BrowseComp", what: "web research", values: [90.2, 76.0, 87.8, 75.1, 80.2], unit: "%" },
  { name: "GDPVal-AA v2.1", what: "knowledge work, Elo", values: [1630, 1649, 1746, 1657, 1631] },
  { name: "Finance Agent v2.1", what: "finance tasks", values: [67.5, 60.6, 62.9, 65.0, 65.4], unit: "%" },
];

function Benchmarks() {
  return (
    <div className="neu space-y-2 p-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="text-left align-bottom">
              <th className="text-muted-foreground px-3 py-2 text-[11px] font-medium">Benchmark</th>
              {BENCH_COLUMNS.map((c, i) => (
                <th key={c} className={cn("px-3 py-2 text-right font-medium", i === BENCH_COLUMNS.length - 1 && "text-muted-foreground")}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {BENCH_ROWS.map((r) => {
              const open = r.values.slice(0, 4).filter((v): v is number => v !== null);
              const top = Math.max(...open);
              return (
                <tr key={r.name} className="border-border/60 border-t">
                  <td className="px-3 py-2.5">
                    <div className="font-medium">{r.name}</div>
                    <div className="text-muted-foreground text-[11px]">{r.what}</div>
                  </td>
                  {r.values.map((v, i) => (
                    <td
                      key={BENCH_COLUMNS[i]}
                      className={cn(
                        "tnum px-3 py-2.5 text-right",
                        i < 4 && v === top && "text-tone-good font-semibold",
                        i === 4 && "text-muted-foreground",
                      )}
                    >
                      {v === null ? "—" : `${v}${r.unit ?? ""}`}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground px-3 pb-2 text-[12px] leading-relaxed">
        From the Inkling 2 Small model card, so one vendor's table; best open model per row in green. The smaller three
        are not in it: their cards compare against other models (Inkling 2 Mini against Gemma 4 31B and Qwen3.8-27B) or
        only publish charts (both Qwen).
      </p>
    </div>
  );
}

function Method() {
  return (
    <section className="neu text-muted-foreground space-y-2 p-5 text-[12.5px] leading-relaxed">
      <FieldLabel>How the numbers are made</FieldLabel>
      <p>
        <span className="text-foreground">Memory</span> = parameters × bytes per weight (Q3 0.44, Q4 0.6, Q8 1.06, or
        the real file size) + KV cache for the context + 1.5 GB of runtime. KV is bf16 from each config.json; an fp8
        cache halves it.
      </p>
      <p>
        <span className="text-foreground">Speed</span> is single-user generation, which is bound by memory bandwidth:
        each token reads the active weights once, so tok/s ≈ bandwidth × efficiency ÷ (active parameters × bytes per
        weight). Efficiency is 0.5–0.6 for one GPU or Mac and 0.1 across several, where the per-layer tensor-parallel
        sync eats most of it at batch size one, and each machine has a single-stream ceiling (70–220 tok/s)
        that bandwidth alone would not show. Batched serving to many users gets far more in total. The box is calibrated on its measured qwen4 run. Multi-token prediction, which most
        of these ship, adds 1.5–2× on top and is left out.
      </p>
      <p>
        The NAS is not in the table: an i3-1315U with 15 GB and no GPU. Hardware is the vendors' published specs, not
        tested here. Archive figures read from the files on {ARCHIVE.checkedOn}; fetched by {ARCHIVE.fetcher}.
      </p>
    </section>
  );
}
