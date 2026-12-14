import type { DiskHealth, Health, HostSummary, Metric } from "@wire";
import { ArrowUpRight, Cpu, HardDrive, MemoryStick, Thermometer } from "lucide-react";
import { Link } from "react-router-dom";
import { Sparkline } from "@/components/charts/sparkline";
import { StatusDot, STATUS_LABEL } from "@/components/primitives";
import { useSeries, type Instance } from "@/hooks/use-series";
import { cn } from "@/lib/utils";

/** The four numbers every machine is read by, in the same order on every
 *  machine: how hot, how busy, how much memory, how full. Whatever else a
 *  device has lives on its own page. */
const TILES = [
  { metric: "temp.hottest", series: "spark.temp", label: "Temperature", icon: Thermometer },
  { metric: "cpu.total", series: "spark.cpu", label: "CPU", icon: Cpu },
  { metric: "mem.percent", series: "spark.mem", label: "Memory", icon: MemoryStick },
  { metric: "fs.percent", series: "spark.disk", label: "Disk", icon: HardDrive },
] as const;

const SERIES_IDS = TILES.map((t) => t.series);

/** Calm until it is not: a healthy number is plain text, and colour is spent
 *  only on the ones worth looking at. */
const VALUE_TONE: Record<Health, string> = {
  ok: "text-foreground",
  unknown: "text-muted-foreground",
  warn: "text-tone-warn",
  bad: "text-tone-bad",
};
const LINE_TONE: Record<Health, string> = {
  ok: "text-muted-foreground/70",
  unknown: "text-muted-foreground/50",
  warn: "text-tone-warn",
  bad: "text-tone-bad",
};

export function DeviceCard({
  host,
  to,
  extra,
  range = "24h",
}: {
  host: HostSummary;
  /** How far back the sparklines reach. */
  range?: "24h" | "7d";
  /** The device's own page. */
  to: string;
  /** One more fact for the header, such as wall power where it is measured. */
  extra?: string;
}) {
  const instance = host.id as Instance;
  const series = useSeries(SERIES_IDS, range, instance, host.status !== "down");
  const uptime = host.metrics.find((m) => m.id === "uptime");

  return (
    <div className="neu flex flex-col gap-5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusDot status={host.status} />
            <h2 className="text-lg font-medium tracking-tight">{host.name}</h2>
            {host.status !== "up" && (
              <span className={cn("text-xs", host.status === "down" ? "text-tone-bad" : "text-tone-warn")}>
                {STATUS_LABEL[host.status]}
              </span>
            )}
          </div>
          <p className="text-muted-foreground mt-0.5 truncate text-[13px]" title={host.role}>
            {host.role}
          </p>
        </div>
        <Link
          to={to}
          className="text-muted-foreground hover:text-foreground hover:bg-muted flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors"
        >
          Details
          <ArrowUpRight className="size-3.5" />
        </Link>
      </div>

      {host.status === "down" ? (
        <p className="text-tone-bad text-sm">{host.error ?? "Not answering."}</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-5 gap-y-5">
          {TILES.map((t) => {
            const m = host.metrics.find((x) => x.id === t.metric);
            const frame = series.frame(t.series);
            return (
              <Tile
                key={t.metric}
                label={t.label}
                icon={t.icon}
                metric={m}
                values={frame?.lines[0]?.values ?? []}
                domain={frame?.domain}
                range={range}
              />
            );
          })}
        </div>
      )}

      {host.status !== "down" && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs">
          <DiskLine disks={host.disks} />
          {uptime?.value != null && <span>Up {uptime.display}</span>}
          {extra && <span>{extra}</span>}
        </div>
      )}
    </div>
  );
}

function Tile({
  label,
  icon: Icon,
  metric,
  values,
  domain,
  range,
}: {
  range: "24h" | "7d";
  label: string;
  icon: typeof Cpu;
  metric: Metric | undefined;
  values: (number | null)[];
  domain?: [number | null, number | null];
}) {
  const health: Health = metric?.health ?? "unknown";
  const real = values.filter((v): v is number => v !== null);
  const peak = real.length ? Math.max(...real) : null;
  const unit = metric?.unit === "celsius" ? "°" : "%";

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Icon className="size-3.5" />
        {label}
      </span>
      <span className={cn("tnum text-[26px] leading-none font-semibold tracking-tight", VALUE_TONE[health])}>
        {metric?.display ?? "—"}
      </span>
      <Sparkline values={values} domain={domain} className={LINE_TONE[health]} />
      <span className="text-muted-foreground flex min-w-0 justify-between gap-2 text-[11px]">
        <span className="truncate" title={metric?.hint}>
          {metric?.hint ?? ""}
        </span>
        {peak !== null && (
          <span className="tnum shrink-0" title={`Highest in the last ${range === "24h" ? "24 hours" : "7 days"}`}>
            {range} max {Math.round(peak)}
            {unit}
          </span>
        )}
      </span>
    </div>
  );
}

/** The disks' health in one line: how many SMART calls healthy, and the
 *  hottest. Only a disk that is not fine gets named, in its own colour, so a
 *  healthy machine costs one short phrase. Each disk's detail is on hover. */
function DiskLine({ disks }: { disks: DiskHealth[] }) {
  if (disks.length === 0) return <span>SMART not reporting</span>;
  const trouble = disks.filter((d) => d.health === "warn" || d.health === "bad");
  const temps = disks.map((d) => d.tempC).filter((t): t is number => t !== null);
  const hottest = temps.length ? Math.max(...temps) : null;
  const title = disks
    .map((d) =>
      [
        `${d.device}${d.model ? ` (${d.model})` : ""}`,
        d.passed === null ? "SMART unknown" : d.passed ? "SMART passed" : "SMART FAILED",
        d.tempC !== null ? `${Math.round(d.tempC)}°C` : null,
        d.wearPercent !== null ? `${Math.round(d.wearPercent)}% worn` : null,
        d.badSectors !== null ? `${d.badSectors} bad sectors` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");

  return (
    <span className="flex items-center gap-1.5" title={title}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          trouble.some((d) => d.health === "bad") ? "bg-tone-bad" : trouble.length ? "bg-tone-warn" : "bg-tone-good",
        )}
      />
      {trouble.length === 0 ? (
        <span>
          {disks.length === 1 ? "Disk healthy" : `${disks.length} disks healthy`}
          {hottest !== null && ` · ${Math.round(hottest)}°`}
        </span>
      ) : (
        <span className={trouble.some((d) => d.health === "bad") ? "text-tone-bad" : "text-tone-warn"}>
          {trouble.map((d) => (d.passed === false ? `${d.device} failing` : `${d.device} needs a look`)).join(", ")}
        </span>
      )}
    </span>
  );
}
