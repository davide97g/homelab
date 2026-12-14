import type { BackupJob, Health, Summary } from "@wire";
import { useState } from "react";
import { ArrowUpRight, BellOff, Boxes, Globe, Router, ShieldCheck, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { AlertStrip } from "@/components/cards/alert-strip";
import { DeviceCard } from "@/components/cards/device-card";
import { FieldLabel, Segmented } from "@/components/primitives";
import { sinceLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The landing page: every device read the same way, then the three things
 *  that cut across them — what is wrong, what it costs, what is running.
 *
 *  It replaces an overview that gave the mini PC a hero and the NAS a list, so
 *  the two could not be compared at a glance; and a landing map that answered
 *  "which path broke" before anyone had asked. The map is one click away. */
export function OverviewPage({ data }: { data: Summary }) {
  const { homelab: box, nas } = data.hosts;
  const power = data.power;
  const [range, setRange] = useState<"24h" | "7d">(readRange);
  const firing = data.alerts.filter((a) => a.state === "firing");

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3 px-1">
          <FieldLabel>Devices</FieldLabel>
          <Segmented<"24h" | "7d">
            label="Sparkline range"
            options={[
              { value: "24h", label: "24 h" },
              { value: "7d", label: "7 days" },
            ]}
            value={range}
            onChange={(next) => {
              setRange(next);
              try {
                localStorage.setItem(RANGE_KEY, next);
              } catch {
                // Forgetting the choice between visits is fine.
              }
            }}
          />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <DeviceCard host={box} to="/metrics/compute" range={range} />
          <DeviceCard host={nas} to="/nas" range={range} />
        </div>
      </section>

      <StatusCard sites={data.sites} url={data.links.status} />

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col gap-2">
          <FieldLabel className="px-1">Alerts</FieldLabel>
          {data.alerts.length === 0 ? (
            <div className="neu text-muted-foreground flex flex-1 items-center gap-2.5 p-4 text-sm">
              <BellOff className="size-4 shrink-0" />
              Nothing firing.
            </div>
          ) : (
            <AlertStrip alerts={[...firing, ...data.alerts.filter((a) => a.state !== "firing")]} limit={3} />
          )}
        </div>

        <div className="flex flex-col gap-2">
          <FieldLabel className="px-1">Backups and Internet</FieldLabel>
          <SafetyCard backups={data.backups} internet={data.internet} />
        </div>

        <div className="flex flex-col gap-2">
          <FieldLabel className="px-1">Power</FieldLabel>
          <Link to="/metrics/power" className="neu group/card flex flex-1 flex-col gap-3 p-4">
            <div className="flex items-baseline gap-2">
              <Zap className="text-muted-foreground size-4 self-center" />
              <span className="tnum text-[26px] leading-none font-semibold">
                {power.wallW === null ? "—" : power.wallW.toFixed(0)}
              </span>
              <span className="text-muted-foreground text-sm">W now</span>
              <ArrowUpRight className="text-muted-foreground ml-auto size-4 opacity-0 transition-opacity group-hover/card:opacity-100" />
            </div>
            <div className="text-muted-foreground tnum flex gap-4 text-xs">
              <span>{power.kwhPerDay === null ? "—" : `${power.kwhPerDay.toFixed(2)} kWh a day`}</span>
              <span>{power.eurPerMonth === null ? "—" : `€${power.eurPerMonth.toFixed(2)} a month`}</span>
            </div>
            {power.source !== "plug" && <p className="text-tone-warn text-[11px]">Plug unreachable, modelled.</p>}
          </Link>
        </div>

        <div className="flex flex-col gap-2">
          <FieldLabel className="px-1">Containers</FieldLabel>
          <Link to="/containers" className="neu group/card flex flex-1 flex-col gap-3 p-4">
            <div className="flex items-baseline gap-2">
              <Boxes className="text-muted-foreground size-4 self-center" />
              <span className="tnum text-[26px] leading-none font-semibold">{data.containers.total}</span>
              <span className="text-muted-foreground text-sm">running</span>
              <ArrowUpRight className="text-muted-foreground ml-auto size-4 opacity-0 transition-opacity group-hover/card:opacity-100" />
            </div>
            <div className="text-muted-foreground tnum flex gap-4 text-xs">
              <span>{data.containers.byInstance.homelab} on homelab</span>
              <span>{data.containers.byInstance.nas} on nas</span>
            </div>
            <div className="grid gap-1">
              {data.containers.top.slice(0, 3).map((c) => (
                <div key={`${c.instance}-${c.name}`} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate">{c.name}</span>
                  <span className={cn("tnum shrink-0", c.cpuPercent >= 50 ? "text-tone-warn" : "text-muted-foreground")}>
                    {c.cpuPercent.toFixed(0)}% CPU
                  </span>
                </div>
              ))}
            </div>
          </Link>
        </div>
      </section>

      <nav className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-2 px-1 text-xs">
        {(
          [
            ["Grafana", data.links.grafana],
            ["Dokploy", data.links.dokploy],
            ["Jellyfin", data.links.jellyfin],
            ["Cinema", data.links.cinema],
            ["Status", data.links.status],
          ] as const
        )
          .filter(([, href]) => Boolean(href))
          .map(([label, href]) => (
            <a key={label} href={href} target="_blank" rel="noreferrer" className="hover:text-foreground flex items-center gap-0.5">
              {label}
              <ArrowUpRight className="size-3" />
            </a>
          ))}
      </nav>
    </div>
  );
}

const DOT: Record<Health, string> = {
  ok: "bg-tone-good",
  warn: "bg-tone-warn",
  bad: "bg-tone-bad",
  unknown: "bg-muted-foreground/40",
};

/** Whether a disaster would be survivable: the last good backup each way, the
 *  last restore drill, and whether the public sites answer. One row each, a
 *  dot for the verdict, colour only where it is not fine. */
function SafetyCard({
  backups,
  internet,
}: {
  backups: BackupJob[];
  internet: Summary["internet"];
}) {
  return (
    <div className="neu flex flex-1 flex-col gap-2.5 p-4 text-xs">
      {backups.length === 0 && (
        <div className="text-muted-foreground flex items-center gap-2">
          <ShieldCheck className="size-4" />
          Backup metrics not reporting.
        </div>
      )}
      {backups.map((b) => (
        <div key={b.id} className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("size-1.5 shrink-0 rounded-full", DOT[b.health])} />
            <span className="truncate">{b.label}</span>
          </span>
          <span
            className={cn(
              "tnum shrink-0",
              b.health === "bad" ? "text-tone-bad" : b.health === "warn" ? "text-tone-warn" : "text-muted-foreground",
            )}
            title={b.lastRunOk === false ? "The last run failed" : undefined}
          >
            {b.lastSuccess ? `${sinceLabel(b.lastSuccess)} ago` : "never"}
            {b.lastRunOk === false && " · last run failed"}
          </span>
        </div>
      ))}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2.5">
        <span className="flex items-center gap-2">
          <Router className="text-muted-foreground size-3.5" />
          Internet line
        </span>
        <span
          className={cn("tnum", internet && !internet.connected ? "text-tone-bad" : "text-muted-foreground")}
          title="The FRITZ!Box's connection to the provider"
        >
          {internet === null
            ? "not reporting"
            : !internet.connected
              ? "disconnected"
              : internet.uptimeS === null
                ? "connected"
                : `connected · ${durationLabel(internet.uptimeS)}`}
        </span>
      </div>
    </div>
  );
}

const RANGE_KEY = "hub.overview.range";

function readRange(): "24h" | "7d" {
  try {
    return localStorage.getItem(RANGE_KEY) === "7d" ? "7d" : "24h";
  } catch {
    return "24h";
  }
}

/** "63 d", "5 h", "12 min": how long the line has held, coarse on purpose. */
function durationLabel(s: number): string {
  if (s >= 2 * 86400) return `${Math.floor(s / 86400)} d`;
  if (s >= 2 * 3600) return `${Math.floor(s / 3600)} h`;
  return `${Math.max(1, Math.floor(s / 60))} min`;
}

/** 99.94%, 100%: two decimals, because the interesting differences are there. */
function uptimeLabel(x: number): string {
  const p = x * 100;
  return `${p >= 99.995 ? "100" : p.toFixed(2)}%`;
}

/** The public status page, recapped where it is noticed: what the world sees
 *  now, the last 30 days as the page's own bars, and the way there. Optional
 *  sites that are off are named but are not a fault. */
function StatusCard({ sites, url }: { sites: Summary["sites"]; url: string }) {
  const health: Health = sites === null ? "unknown" : sites.down.length === 0 ? "ok" : sites.up === 0 ? "bad" : "warn";
  const headline =
    sites === null
      ? "Public sites not probed"
      : sites.down.length === 0
        ? "All public sites up"
        : sites.down.length === 1
          ? `${sites.down[0]} is down`
          : `${sites.down.length} public sites down`;
  const host = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="neu group/card flex flex-col gap-4 p-4 md:flex-row md:items-center md:gap-6"
    >
      <div className="flex min-w-0 shrink-0 items-center gap-3 md:w-60">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", TINT[health])}>
          <Globe className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{headline}</div>
          <div className="text-muted-foreground group-hover/card:text-foreground flex items-center gap-0.5 text-xs transition-colors">
            {host}
            <ArrowUpRight className="size-3" />
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex h-8 items-stretch gap-[3px]" aria-label="Uptime per day, last 30 days">
          {(sites?.days ?? []).map((u, i, all) => (
            <span
              key={i}
              className={cn("min-w-0 flex-1 rounded-[2px]", dayTone(u))}
              title={`${all.length - 1 - i === 0 ? "Last 24 h" : `${all.length - 1 - i} d ago`}: ${u === null ? "no data" : uptimeLabel(u)}`}
            />
          ))}
        </div>
        <div className="text-muted-foreground flex justify-between text-[11px]">
          <span>30 days ago</span>
          <span>today</span>
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-0.5 text-xs md:w-44 md:items-end md:text-right">
        <span className={cn("tnum text-sm font-medium", health === "bad" ? "text-tone-bad" : health === "warn" ? "text-tone-warn" : "")}>
          {sites === null ? "—" : `${sites.up} of ${sites.total} up`}
        </span>
        {sites?.uptime30d != null && (
          <span className="text-muted-foreground tnum">{uptimeLabel(sites.uptime30d)} over 30 days</span>
        )}
        {sites && sites.down.length > 1 && (
          <span className="text-tone-warn truncate" title={sites.down.join(", ")}>
            Down: {sites.down.join(", ")}
          </span>
        )}
        {sites && sites.off.length > 0 && (
          <span className="text-muted-foreground truncate" title="Switched off on purpose">
            Off: {sites.off.join(", ")}
          </span>
        )}
      </div>
    </a>
  );
}

const TINT: Record<Health, string> = {
  ok: "bg-tone-good/15 text-tone-good",
  warn: "bg-tone-warn/15 text-tone-warn",
  bad: "bg-tone-bad/15 text-tone-bad",
  unknown: "bg-muted text-muted-foreground",
};

/** The status page's thresholds, so a bar here and there mean the same. */
function dayTone(u: number | null): string {
  if (u === null) return "bg-muted";
  if (u >= 0.9995) return "bg-tone-good/70";
  if (u >= 0.99) return "bg-tone-good/40";
  if (u >= 0.95) return "bg-tone-warn/70";
  return "bg-tone-bad/70";
}
