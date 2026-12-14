import type { Summary } from "@wire";
import { Navigate } from "react-router-dom";
import { ActionsPage } from "@/pages/actions";
import { AskPage } from "@/pages/ask";
import { ContainersPage } from "@/pages/containers";
import { LogsPage } from "@/pages/logs";
import { MapPage } from "@/pages/map";
import { MediaPage } from "@/pages/media";
import { MetricsTabs } from "@/pages/metrics";
import { ModelsPage } from "@/pages/models";
import { NasPage } from "@/pages/nas";
import { OverviewPage } from "@/pages/overview";

/** Route content in one place, so adding a page is one entry here and one in the
 *  sidebar rather than a hunt through a router tree. */
export const PAGES: { path: string; element: (data: Summary) => React.ReactNode }[] = [
  // Every device read the same way. The first entry is also the fallback route.
  { path: "/", element: (data) => <OverviewPage data={data} /> },
  { path: "/map", element: (data) => <MapPage data={data} view="paths" /> },
  { path: "/map/services", element: (data) => <MapPage data={data} view="services" /> },
  { path: "/metrics/compute", element: (data) => <MetricsTabs data={data} tab="compute" /> },
  { path: "/metrics/power", element: (data) => <MetricsTabs data={data} tab="power" /> },
  { path: "/metrics/network", element: (data) => <MetricsTabs data={data} tab="network" /> },
  { path: "/metrics/storage", element: (data) => <MetricsTabs data={data} tab="storage" /> },
  { path: "/containers", element: () => <ContainersPage /> },
  { path: "/logs", element: () => <LogsPage /> },
  // The summary is passed in because the host card inside the graph is drawn
  // from it: the box carries the pipeline, and its numbers have one source.
  { path: "/media", element: (data) => <MediaPage data={data} /> },
  // Not in the sidebar: the NAS card's Details link on the overview.
  { path: "/nas", element: () => <NasPage /> },
  // The open-weight archive on the NAS, and what each model would need to run.
  { path: "/models", element: () => <ModelsPage /> },
  { path: "/actions", element: () => <ActionsPage /> },
  // Answers someone kept. The composer that produces them is in the shell.
  { path: "/ask", element: () => <AskPage /> },

  // Old addresses, from before the sections were folded together. Kept so
  // bookmarks and the topology's own links still land somewhere.
  ...(
    [
      ["/overview", "/"],
      ["/atlas", "/map/services"],
      ["/metrics", "/metrics/compute"],
      ["/compute", "/metrics/compute"],
      ["/power", "/metrics/power"],
      ["/network", "/metrics/network"],
      ["/storage", "/metrics/storage"],
    ] as const
  ).map(([from, to]) => ({ path: from, element: () => <Navigate to={to} replace /> })),
];
