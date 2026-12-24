// Standalone dock document (dock.html): the SAME DockApp the robot page
// embeds, mounted on its own page. It reaches the canvas only through
// use-dock's port, implemented here over HTTP (/actions) instead of the
// app's live setters. The dock's own data already lives server-side, so
// nothing is migrated.
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { api } from "./api";
import { EMPTY_SLOTS, type Notice, type OverlaySlots } from "./app-shared";
import { DockApp } from "./dock-app";
import { queryClient } from "./queryClient";
import { useDock, type DockTabsApi, type UseDockDeps } from "./use-dock";
import "./host.css";
import "./theme.css";

function DockPage() {
  const [slots, setSlots] = useState<OverlaySlots>(EMPTY_SLOTS);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [canvasMemoryData, setCanvasMemoryData] =
    useState<UseDockDeps["canvasMemoryData"]>(undefined);
  const linkedDockIdRef = useRef<number | null>(null);
  const tabsApiRef = useRef<DockTabsApi | null>(null);
  const explicitEmptySaveRef = useRef(false);
  const creationsRef = useRef<readonly { summary: string }[]>([]);
  const voiceOnRef = useRef(true);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Seed from the canvas memory (the same row the app writes).
  useEffect(() => {
    void api
      .getCanvasMemory({})
      .then((memory) => {
        setCanvasMemoryData(memory);
        setSlots(memory.slots ?? EMPTY_SLOTS);
        creationsRef.current = memory.creations ?? [];
        linkedDockIdRef.current = memory.dockWindowId ?? null;
      })
      .catch(() => {});
  }, []);

  // The port's write side: POST the same action the app calls.
  const persistSlots = (next: OverlaySlots, summary?: string) => {
    setSlots(next);
    void api
      .saveCanvasMemory({
        slots: next,
        ...(summary ? { summary } : {}),
        dockWindowId: linkedDockIdRef.current,
      })
      .then((memory) => setCanvasMemoryData(memory))
      .catch(() => {});
  };

  const port: UseDockDeps = useMemo(
    () => ({
      slots,
      slotsRef,
      setSlots,
      canvasMemoryData,
      linkedDockIdRef,
      // No overlay view on this page: the pinch trigger stays at rest.
      viewScalePct: 100,
      resetView: () => {},
      introDone: true,
      setNotice,
      // No tab strip here: the dock falls back to the canvas itself.
      tabsApiRef,
      explicitEmptySaveRef,
      persistSlots,
      creationsRef,
      voiceOnRef,
    }),
    [slots, canvasMemoryData],
  );
  const dock = useDock(port);

  // This page IS the dock: raise it on mount (the app has a stage chip;
  // here there is no stage).
  useEffect(() => {
    dock.openDock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={stageRef} className="relative h-dvh w-full overflow-hidden bg-[#050807] text-[#eafff0]">
      <DockApp
        dock={dock}
        setNotice={setNotice}
        stageRef={stageRef}
        // The standalone page's equivalents of the app's helpers. Both
        // drop the previous window's dock link BEFORE persisting slots:
        // linkedDockIdRef rides inside persistSlots, so leaving it set
        // would store a fresh library app (or empty canvas) under the
        // old row's dockWindowId and let a later auto-sync overwrite
        // that saved row.
        eraseIconWindow={() => {
          dock.setDockLink(null);
          dock.dockSyncedRef.current = null;
          dock.restoredNameRef.current = null;
          persistSlots(EMPTY_SLOTS, "Erased from its icon.");
          dock.closeDock();
          setNotice({
            kind: "ok",
            text: "Erased — gone from the canvas; it was not saved to the dock.",
          });
        }}
        openLibraryApp={(app) => {
          dock.setDockLink(null);
          dock.dockSyncedRef.current = null;
          dock.restoredNameRef.current = { name: app.name, slots: app.slots };
          persistSlots(app.slots, `Opened “${app.name}” from the tool library.`);
          dock.closeDock();
          return true;
        }}
      />
      {notice && (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-4 top-2 z-50 rounded-full bg-[rgba(6,10,7,0.9)] px-3 py-1.5 text-center text-xs text-[#eafff0]"
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}

const rootEl = document.querySelector<HTMLElement>("[data-dock-app-root]");
if (!rootEl) throw new Error("missing dock root element");
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <DockPage />
    </QueryClientProvider>
  </StrictMode>,
);
