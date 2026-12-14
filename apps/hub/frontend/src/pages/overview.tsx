import type { Summary } from "@wire";
import { ArrowUpRight, BellOff, Boxes, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { AlertStrip } from "@/components/cards/alert-strip";
import { DeviceCard } from "@/components/cards/device-card";
import { FieldLabel } from "@/components/primitives";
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
  const firing = data.alerts.filter((a) => a.state === "firing");

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <DeviceCard host={box} to="/metrics/compute" />
        <DeviceCard host={nas} to="/nas" />
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-3">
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
