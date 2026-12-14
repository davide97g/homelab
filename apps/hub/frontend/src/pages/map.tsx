import type { Summary } from "@wire";
import { SubNav } from "@/components/shell/sub-nav";
import { AtlasPage } from "@/pages/atlas";
import { TopologyPage } from "@/pages/topology";

/** The two pictures of the estate, as two tabs of one entry: the paths between
 *  the flats, and the services on the machines. */
export const MAP_TABS = [
  { to: "/map", label: "Paths" },
  { to: "/map/services", label: "Services" },
] as const;

export function MapPage({ data, view }: { data: Summary; view: "paths" | "services" }) {
  return (
    // The pictures fill the height they are given, so the tabs take their own
    // row and hand the rest down rather than stacking on top of a full page.
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SubNav tabs={MAP_TABS} label="Map" />
      <div className="min-h-0 flex-1">
        {view === "paths" ? <TopologyPage /> : <AtlasPage data={data} />}
      </div>
    </div>
  );
}
