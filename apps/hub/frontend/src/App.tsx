import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { LoginCard } from "@/components/shell/login-card";
import { initialExpanded, rememberSidebar, Sidebar, TabBar } from "@/components/shell/sidebar";
import { Booting } from "@/components/shell/trace";
import { TopBar } from "@/components/shell/top-bar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { usePoll } from "@/hooks/use-poll";
import { fetchSession, fetchSummary, logout } from "@/lib/api";
import { PAGES } from "@/pages/registry";

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);

  useEffect(() => {
    fetchSession()
      .then((s) => setAuthed(s.authenticated))
      .catch(() => setAuthed(false));
  }, []);

  return (
    <TooltipProvider delayDuration={120}>
      {authed === null ? (
        <Booting label="checking your session" />
      ) : authed ? (
        <Shell onSignedOut={() => setAuthed(false)} />
      ) : (
        <LoginCard onAuthed={() => setAuthed(true)} />
      )}
    </TooltipProvider>
  );
}

function Shell({ onSignedOut }: { onSignedOut: () => void }) {
  const load = useCallback((signal: AbortSignal) => fetchSummary(signal), []);
  const { data, error, loading, expired, refreshedAt } = usePoll(load, 5000);
  const [expanded, setExpanded] = useState(initialExpanded);
  const [stuck, setStuck] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const location = useLocation();

  useSpotlight();

  // The page scrolls inside <main>, not the window, so the top bar is told
  // when something has slid under it. Only the crossing re-renders.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    setStuck(el.scrollTop > 4);
    const onScroll = () => setStuck(el.scrollTop > 4);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [location.pathname]);

  useEffect(() => {
    if (expired) onSignedOut();
  }, [expired, onSignedOut]);

  function toggleSidebar() {
    setExpanded((was) => {
      rememberSidebar(!was);
      return !was;
    });
  }

  async function signOut() {
    await logout().catch(() => undefined);
    onSignedOut();
  }

  return (
    // The left/right safe-area insets live on the shell rather than on each
    // child: in landscape on a notched phone every one of them would otherwise
    // need the same pair.
    <div className="flex h-full pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <div className="hidden shrink-0 py-6 pl-6 lg:block">
        <Sidebar data={data} expanded={expanded} onToggle={toggleSidebar} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          data={data}
          refreshedAt={refreshedAt}
          loading={loading}
          stuck={stuck}
          onSignOut={() => void signOut()}
        />

        {/* The bottom padding clears the phone tab bar and the home indicator,
            so the last card on a page is never under either. */}
        <main
          ref={scroller}
          key={location.pathname}
          className="animate-in fade-in-0 pb-tabbar min-h-0 flex-1 overflow-y-auto px-4 pt-1 duration-300 lg:px-6 lg:pb-8"
        >
          {error && !data && (
            <div className="neu text-tone-bad mx-auto mt-6 max-w-lg p-5 text-sm">
              Could not reach the hub's API: {error}
            </div>
          )}

          {data && (
            <Suspense
              fallback={
                <div className="flex h-72 items-center justify-center">
                  <Booting label="loading the page" />
                </div>
              }
            >
              <Routes>
                {PAGES.map(({ path, element }) => (
                  <Route key={path} path={path} element={element(data)} />
                ))}
                {/* Any unknown path lands on the overview rather than a dead end. */}
                <Route path="*" element={PAGES[0]!.element(data)} />
              </Routes>
            </Suspense>
          )}

          {!data && !error && (
            <div className="flex h-72 items-center justify-center">
              <Booting label="reading both machines" />
            </div>
          )}
        </main>
      </div>

      <TabBar onSignOut={() => void signOut()} />

    </div>
  );
}

/** Cards light up under the pointer (`.neu::after` in index.css): one listener
 *  for the whole page, at most once a frame. */
function useSpotlight() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let frame = 0;
    let last: PointerEvent | null = null;
    const onMove = (e: PointerEvent) => {
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const card = (last?.target as Element | null)?.closest?.<HTMLElement>(".neu");
        if (!card || !last) return;
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${last.clientX - r.left}px`);
        card.style.setProperty("--my", `${last.clientY - r.top}px`);
      });
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      document.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);
}
