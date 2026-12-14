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
          <FieldLabel className="px-1">Backups and sites</FieldLabel>
          <SafetyCard backups={data.backups} sites={data.sites} internet={data.internet} statusUrl={data.links.status} />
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
  sites,
  internet,
  statusUrl,
}: {
  statusUrl: string;
  backups: BackupJob[];
  sites: Summary["sites"];
  internet: Summary["internet"];
}) {
  const siteHealth: Health = sites === null ? "unknown" : sites.down.length === 0 ? "ok" : sites.up === 0 ? "bad" : "warn";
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
      {/* The public sites, recapped, and the way to the page the world sees. */}
      <a
        href={statusUrl}
        target="_blank"
        rel="noreferrer"
        className="hover:bg-muted/60 -mx-2 flex flex-col gap-1 rounded-md px-2 py-1.5 transition-colors"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Globe className="text-muted-foreground size-3.5" />
            Public sites
          </span>
          <span
            className={cn(
              "tnum",
              siteHealth === "ok" ? "text-muted-foreground" : siteHealth === "unknown" ? "text-muted-foreground" : siteHealth === "bad" ? "text-tone-bad" : "text-tone-warn",
            )}
            title={sites?.down.length ? `Down: ${sites.down.join(", ")}` : undefined}
          >
            {sites === null ? "not probed" : `${sites.up} of ${sites.total} up`}
          </span>
        </div>
        {sites && sites.down.length > 0 && (
          <p className="text-tone-warn truncate" title={sites.down.join(", ")}>
            Down: {sites.down.join(", ")}
          </p>
        )}
        {sites && sites.off.length > 0 && (
          <p className="text-muted-foreground truncate" title="Switched off on purpose">
            Off: {sites.off.join(", ")}
          </p>
        )}
        <div className="text-muted-foreground flex items-center justify-between gap-2">
          <span className="tnum whitespace-nowrap" title="Share of the last 30 days the sites answered">
            {sites?.uptime30d != null ? `${uptimeLabel(sites.uptime30d)} · 30 d` : ""}
          </span>
          <span className="flex items-center gap-0.5 whitespace-nowrap" title={statusUrl}>
            Status page
            <ArrowUpRight className="size-3" />
          </span>
        </div>
      </a>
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
