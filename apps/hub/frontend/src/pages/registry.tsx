import type { Summary } from "@wire";
import { lazy } from "react";
import { Navigate } from "react-router-dom";
import { OverviewPage } from "@/pages/overview";

// Every page but the landing one is its own chunk, fetched on first visit:
// the 3D map, the chart layer and the media graph do not all have to arrive
// before the overview can draw.
const ActionsPage = lazy(() => import("@/pages/actions").then((m) => ({ default: m.ActionsPage })));
const ContainersPage = lazy(() => import("@/pages/containers").then((m) => ({ default: m.ContainersPage })));
const EchoPage = lazy(() => import("@/pages/echo").then((m) => ({ default: m.EchoPage })));
const LogsPage = lazy(() => import("@/pages/logs").then((m) => ({ default: m.LogsPage })));
const MediaPage = lazy(() => import("@/pages/media").then((m) => ({ default: m.MediaPage })));
const MetricsTabs = lazy(() => import("@/pages/metrics").then((m) => ({ default: m.MetricsTabs })));
const ModelsPage = lazy(() => import("@/pages/models").then((m) => ({ default: m.ModelsPage })));
const NasPage = lazy(() => import("@/pages/nas").then((m) => ({ default: m.NasPage })));
const TopologyPage = lazy(() => import("@/pages/topology").then((m) => ({ default: m.TopologyPage })));

/** Route content in one place, so adding a page is one entry here and one in the
 *  sidebar rather than a hunt through a router tree. */
export const PAGES: { path: string; element: (data: Summary) => React.ReactNode }[] = [
  // Every device read the same way. The first entry is also the fallback route.
  { path: "/", element: (data) => <OverviewPage data={data} /> },
  // The estate as paths between the two flats. The services view that sat
  // beside it was retired: the containers page says the same thing as a list.
  { path: "/map", element: () => <TopologyPage /> },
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
  // The voice assistant in the living room: its state, what to say, every link.
  { path: "/echo", element: () => <EchoPage /> },
  { path: "/actions", element: () => <ActionsPage /> },

  // Old addresses, from before the sections were folded together. Kept so
  // bookmarks and the topology's own links still land somewhere.
  ...(
    [
      ["/overview", "/"],
      ["/atlas", "/map"],
      ["/map/services", "/map"],
      ["/metrics", "/metrics/compute"],
      ["/compute", "/metrics/compute"],
      ["/power", "/metrics/power"],
      ["/network", "/metrics/network"],
      ["/storage", "/metrics/storage"],
    ] as const
  ).map(([from, to]) => ({ path: from, element: () => <Navigate to={to} replace /> })),
];
