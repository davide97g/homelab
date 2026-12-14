import type { Summary } from "@wire";
import { SubNav } from "@/components/shell/sub-nav";
import { type PanelSpec, MetricsPage } from "@/pages/metrics-page";
import { StoragePage } from "@/pages/storage";

/** Compute, power, network and storage: four sidebar entries once, one now.
 *  They are the same page — a range, the machines, a grid — over different
 *  panels, so they read as tabs of one thing rather than four places to go. */
export const METRIC_TABS = [
  { to: "/metrics/compute", label: "Compute" },
  { to: "/metrics/power", label: "Power" },
  { to: "/metrics/network", label: "Network" },
  { to: "/metrics/storage", label: "Storage" },
] as const;

const PANELS: Record<"compute" | "power" | "network", { panels: PanelSpec[]; note?: string }> = {
  compute: {
    panels: [
      { id: "cpu.total" },
      { id: "mem.breakdown" },
      { id: "temp.band", wide: true },
      { id: "load" },
      { id: "cpu.modes" },
      { id: "cpu.percore", wide: true, height: 240 },
      { id: "temp.sensors", wide: true, height: 240 },
    ],
  },
  power: {
    panels: [
      { id: "power.wall", wide: true, height: 240 },
      { id: "energy.daily" },
      { id: "power.plug" },
      { id: "power.nas", wide: true },
    ],
    note: "Wall power exists only for the mini PC — it is the machine on the metering plug.",
  },
  network: {
    panels: [
      { id: "net.throughput", wide: true, height: 240 },
      { id: "net.internet", wide: true },
      { id: "net.errors" },
      { id: "net.containers" },
    ],
    note: "The Internet line exists only under the mini PC: it is the FRITZ!Box's count for the whole house.",
  },
};

export function MetricsTabs({ data, tab }: { data: Summary; tab: "compute" | "power" | "network" | "storage" }) {
  return (
    // The tabs ride in the chart pages' own sticky toolbar, beside the range.
    // Storage leads with its capacity recap, so there they sit above it.
    tab === "storage" ? (
      <div className="space-y-4">
        <SubNav tabs={METRIC_TABS} label="Metrics" />
        <StoragePage data={data} />
      </div>
    ) : (
      <MetricsPage
        key={tab}
        data={data}
        panels={PANELS[tab].panels}
        note={PANELS[tab].note}
        leading={<SubNav tabs={METRIC_TABS} label="Metrics" />}
      />
    )
  );
}
