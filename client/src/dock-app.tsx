// The orb dock and tool library UI, extracted from App so the SAME
// component can mount in its own document (dock.html via dock-main.tsx).
// It reaches the canvas only through the port in use-dock (UseDockDeps):
// the app hands it its live setters; the standalone page hands it the
// same actions over HTTP.

import type {
  Dispatch,
  RefObject,
  PointerEvent as ReactPointerEvent,
  SetStateAction,
} from "react";
import { cleanWindowName } from "./dock";
import { LIBRARY_APPS, type LibraryAppDef } from "./library";
import type { Notice } from "./app-shared";
import { useDock } from "./use-dock";

type DockApi = ReturnType<typeof useDock>;

export function DockApp({
  dock,
  setNotice,
  stageRef,
  eraseIconWindow,
  openLibraryApp,
}: {
  /** Everything the dock does, from useDock. */
  dock: DockApi;
  /** The app's notice line (the dock reports its own actions). */
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  /** The stage the mini icon is dragged across. */
  stageRef: RefObject<HTMLDivElement | null>;
  eraseIconWindow: () => void;
  openLibraryApp: (app: LibraryAppDef, opts?: { quiet?: boolean }) => boolean;
}) {
  const {
    dockOpen,
    dockActive,
    setDockActive,
    dockIconsHidden,
    setDockIconsHidden,
    dockMode,
    miniDrag,
    setMiniDrag,
    miniDragRef,
    orbRef,
    dockWindows,
    libraryWindows,
    dockHasWindow,
    windowThumb,
    linkedDock,
    windowIsIcon,
    setWindowIsIcon,
    openDock,
    closeDock,
    backToDockWindows,
    orbSwipeFiredRef,
    orbFeedShowing,
    orbSwipeArmed,
    onOrbPointerDown,
    onOrbPointerMove,
    onOrbPointerEnd,
    dockPeek,
    dockResting,
    dockShown,
    linkedHere,
    dockWindowName,
    restoreDockWindow,
    pinnedCartridges,
    mountCartridge,
    unpinCartridge,
    deleteDockMutation,
    saveWindowToDock,
  } = dock;

  const onMiniPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const card = e.currentTarget.getBoundingClientRect();
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    miniDragRef.current = {
      pointerId: e.pointerId,
      dx: e.clientX - card.left,
      dy: e.clientY - card.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setMiniDrag({ x: card.left - stage.left, y: card.top - stage.top });
  };
  const onMiniPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    setMiniDrag({
      x: e.clientX - stage.left - drag.dx,
      y: e.clientY - stage.top - drag.dy,
    });
  };
  const onMiniPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    miniDragRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const orb = orbRef.current?.getBoundingClientRect();
    const card = e.currentTarget.getBoundingClientRect();
    const cx = card.left + card.width / 2;
    const cy = card.top + card.height / 2;
    if (
      orb &&
      cx >= orb.left - 12 &&
      cx <= orb.right + 12 &&
      cy >= orb.top - 12 &&
      cy <= orb.bottom + 12
    ) {
      // Dropped on the orb — or on the tool, when the dock is
      // in library mode: the window files into the list whose
      // form it was dropped on.
      saveWindowToDock(dockMode);
      return;
    }
    setMiniDrag(null);
  };

  return (
    <>
        {dockShown && (
          <div
            className="pointer-events-none absolute inset-0 z-30"
            role={dockOpen ? "dialog" : undefined}
            aria-label={
              dockMode === "library"
                ? "Orb dock — general-purpose library"
                : "Orb dock — saved windows"
            }
          >
            {dockOpen && (
              <div className="absolute inset-0 bg-[rgba(3,6,4,0.45)]" />
            )}
            {dockOpen && (
              <div className="absolute inset-x-0 top-2 flex justify-center px-12">
                <p className="rounded-full bg-[rgba(6,10,7,0.88)] px-3 py-1.5 text-center text-xs leading-snug text-[var(--text)]">
                  {dockMode === "library"
                    ? dockHasWindow
                      ? "The general-purpose library — drag the window's icon into the tool to save it here. Tap an app to bring it out, or tap the tool to put the library away."
                      : "The general-purpose library — tap an app to bring it out, or tap the tool to put the library away."
                    : dockIconsHidden
                      ? "Icons hidden — tap the orb to bring them back, or swipe up on the orb for the tool library."
                      : dockActive
                        ? dockWindows.length > 0 || pinnedCartridges.length > 0
                          ? "Scroll the saved windows and cartridges — tap a window to bring it back, tap a cartridge to mount it. Tap the orb to hide the icons."
                          : "No saved windows yet — drag a window's icon into the orb to save the first one."
                        : dockHasWindow
                        ? windowIsIcon
                          ? linkedDock
                            ? `Your window is its icon now — it's saved in the dock as “${linkedDock.name}”, and edits update it by themselves. Drag the icon into the orb to put it away, tap the × on the icon to erase it, or close the dock and it turns back into your window.`
                            : "Your window is its icon now — drag the icon into the orb to save it, tap the × on the icon to erase it, or close the dock and it turns back into your window."
                          : linkedDock
                            ? `This window is saved in the dock as “${linkedDock.name}” — edits update it by themselves. Drag it into the orb to put it away, or tap the orb to scroll your saved windows.`
                            : "Drag the window into the orb to save it — or tap the orb to scroll your saved windows."
                        : "Tap the orb to scroll your saved windows — or swipe up on it for the tool library."}
                </p>
              </div>
            )}
            {dockOpen && (
              <button
                type="button"
                aria-label="Close the orb dock"
                onClick={closeDock}
                className="pointer-events-auto absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.9)] text-lg text-[var(--text)]"
              >
                ×
              </button>
            )}

            {/* The window as its icon: a draggable card standing
                in for the window on the canvas, wearing the
                icon + animation pre-generated when the window
                was created. Drag it into the orb to save it to
                the saved-windows list — or, while the dock wears
                the tool, into the tool to save it into the
                library; the card's words follow the form on
                screen. Let go anywhere else and it springs back
                to its perch. A window LINKED to its dock row
                wears different words: it is already saved and
                its edits update the row by themselves, so its
                card says so, and dragging it in just puts it
                away (or moves it, when its row lives in the
                other list).
                When the window was pinched small into
                this icon, the card also wears a little × in its
                corner — the same erase concept as the × on a
                saved window inside the dock: tap it and the
                window is erased right there, discarded without
                ever being saved, no asking needed. */}
            {/* Desktop replacement for the pinch: a button that turns
                the window into its icon, ready to drag into the orb
                with a mouse. The pinch gesture stays for phones. */}
            {dockOpen && dockHasWindow && !dockIconsHidden && !windowIsIcon && (
              <button
                type="button"
                data-touch
                aria-label="Turn the window into its icon to drag into the orb"
                onClick={() => {
                  setWindowIsIcon(true);
                  setNotice({
                    kind: "ok",
                    text: "Your window is its icon now — drag the icon into the orb to save it to the dock, or close the dock and it turns back into your window.",
                  });
                }}
                className="pointer-events-auto absolute left-2 top-2 flex h-9 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.9)] px-3 font-mono text-xs text-[var(--dim)]"
              >
                <span aria-hidden>⇩</span> icon
              </button>
            )}
            {dockOpen &&
              dockHasWindow &&
              !dockIconsHidden && (
              <div
                data-touch
                role="button"
                aria-label={
                  dockMode === "library"
                    ? linkedDock
                      ? linkedHere
                        ? `Window on the canvas: ${dockWindowName()}. It is saved in the tool library as ${linkedDock.name}, and edits update it automatically. Drag its icon into the tool to put it away.`
                        : `Window on the canvas: ${dockWindowName()}. It is saved in the orb dock as ${linkedDock.name}. Drag its icon into the tool to move it into the library.`
                      : `Window on the canvas: ${dockWindowName()}. Drag its icon into the tool to save it to the library.`
                    : linkedDock
                      ? linkedHere
                        ? `Window on the canvas: ${dockWindowName()}. It is saved in the dock as ${linkedDock.name}, and edits update it automatically. Drag its icon into the orb to put it away.`
                        : `Window on the canvas: ${dockWindowName()}. It is saved in the tool library as ${linkedDock.name}. Drag its icon into the orb to move it to your saved windows.`
                      : `Window on the canvas: ${dockWindowName()}. Drag its icon into the orb to save it.`
                }
                onPointerDown={onMiniPointerDown}
                onPointerMove={onMiniPointerMove}
                onPointerUp={onMiniPointerUp}
                onPointerCancel={() => {
                  miniDragRef.current = null;
                  setMiniDrag(null);
                }}
                className="pointer-events-auto absolute w-40 cursor-grab touch-none rounded-xl border border-[var(--accent)] bg-[rgba(10,16,11,0.94)] p-3 shadow-[0_0_24px_rgba(61,255,115,0.25)]"
                style={
                  miniDrag
                    ? { left: miniDrag.x, top: miniDrag.y }
                    : {
                        left: "50%",
                        top: "15%",
                        transform: "translateX(-50%)",
                      }
                }
              >
                {windowIsIcon && (
                  <button
                    type="button"
                    aria-label={`Erase the window ${dockWindowName()} — delete it without saving it to the dock`}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      eraseIconWindow();
                    }}
                    className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.95)] text-base leading-none text-[var(--text)] shadow-lg"
                  >
                    ×
                  </button>
                )}
                <div className="flex items-center justify-center py-1">
                  <span
                    aria-hidden
                    className={`text-4xl leading-none ${windowThumb && windowThumb.anim !== "none" ? `ov-${windowThumb.anim}` : ""}`}
                    style={{ color: windowThumb?.color ?? "#3dff73" }}
                  >
                    {windowThumb?.glyph ?? "✦"}
                  </span>
                </div>
                <p className="line-clamp-2 text-center text-xs font-bold leading-snug text-[var(--text)]">
                  {dockWindowName()}
                </p>
                <p className="mt-1 text-center font-mono text-[10px] uppercase tracking-wide text-[var(--dim)]">
                  {dockMode === "library"
                    ? windowIsIcon
                      ? linkedDock
                        ? linkedHere
                          ? "Your window, as its icon — saved in the library, edits update it; drag into the tool to put away, or tap × to erase"
                          : "Your window, as its icon — drag into the tool to move it into the library, or tap × to erase"
                        : "Your window, as its icon — drag into the tool to save it to the library, or tap × to erase"
                      : linkedDock
                        ? linkedHere
                          ? "Saved in the library — edits update it by themselves"
                          : "Saved in the orb dock — drag into the tool to move it here"
                        : "Drag into the tool to save it to the library"
                    : windowIsIcon
                      ? linkedDock
                        ? linkedHere
                          ? "Your window, as its icon — saved in the dock, edits update it; drag into the orb to put away, or tap × to erase"
                          : "Your window, as its icon — drag into the orb to move it to your windows, or tap × to erase"
                        : "Your window, as its icon — drag into the orb to save, or tap × to erase"
                      : linkedDock
                        ? linkedHere
                          ? "Saved in the dock — edits update it by themselves"
                          : "Saved in the library — drag into the orb to move it here"
                        : "Drag into the orb to save"}
                </p>
              </div>
            )}

            {/* The dock's two feeds — one design, two lists.
                WINDOWS (the home list): appears when the machine
                is activated. A plain sideways scroll — swipe on
                the phone, scroll on desktop — through the saved
                windows like a social feed; each card's animated
                thumbnail is the one pre-generated when that
                window was created. Tapping a card restores that
                window.
                LIBRARY: the same feed swapped to the
                general-purpose apps — Calculator, Notes,
                Timer, Weather, Media — each a real
                working app that opens onto the canvas, followed
                by the windows the user saved INTO the library by
                dragging them onto the tool. The way between the
                forms is the orb itself: swipe up on the
                displayed, unselected orb to turn it into the
                tool — displayed only — and swipe up on the
                tool to turn it back; tapping either form opens
                its list. */}
            {dockActive && !dockIconsHidden && dockMode === "windows" && (
              <div
                className="pointer-events-auto absolute inset-x-0 bottom-32"
                aria-label="Saved windows"
              >
                <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                  {dockWindows.length === 0 &&
                    pinnedCartridges.length === 0 && (
                    <div className="w-64 shrink-0 snap-center rounded-xl border border-dashed border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-3 shadow-lg">
                      <p className="text-center text-xs font-bold leading-snug text-[var(--text)]">
                        No saved windows yet
                      </p>
                      <p className="mt-1 text-center text-xs leading-snug text-[var(--dim)]">
                        Drag a window's icon into the orb to save
                        the first one here. Swipe up on the
                        unselected orb for the tool library.
                      </p>
                    </div>
                  )}
                  {dockWindows.map((w) => (
                    <div
                      key={w.id}
                      className={`w-36 shrink-0 snap-center rounded-xl border bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg ${
                        linkedDock?.id === w.id
                          ? "border-[var(--accent)]"
                          : "border-[var(--border)]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-label={`Restore saved window ${cleanWindowName(w.name)}`}
                        onClick={() => restoreDockWindow(w)}
                        className="block w-full text-left"
                      >
                        <span className="flex items-center justify-center py-1.5">
                          <span
                            aria-hidden
                            className={`text-4xl leading-none ${w.thumbAnim !== "none" ? `ov-${w.thumbAnim}` : ""}`}
                            style={{ color: w.thumbColor }}
                          >
                            {w.thumbGlyph}
                          </span>
                        </span>
                        <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                          {cleanWindowName(w.name)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                          {new Date(w.createdAt).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric" },
                          )}{" "}
                          · tap to open
                        </span>
                        {linkedDock?.id === w.id && (
                          <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wide text-[var(--accent)]">
                            Open now · edits save here
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete saved window ${cleanWindowName(w.name)}`}
                        onClick={() => deleteDockMutation.mutate(w.id)}
                        className="mt-1 flex h-7 w-7 items-center justify-center rounded text-sm text-[var(--dim)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {/* Cartridges (proving slice): pinned folders on
                      the sidecar console, riding the same feed.
                      Tap mounts one into the console; × unpins it
                      from the dock (folder + state stay put). */}
                  {pinnedCartridges.map((c) => (
                    <div
                      key={c.id}
                      className="w-36 shrink-0 snap-center rounded-xl border border-[var(--accent)] bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg"
                    >
                      <button
                        type="button"
                        aria-label={`Mount cartridge ${c.title}`}
                        onClick={() => mountCartridge(c.id)}
                        className="block w-full text-left"
                      >
                        <span className="flex items-center justify-center py-1.5">
                          <span
                            aria-hidden
                            className="ov-pulse text-4xl leading-none text-[var(--accent)]"
                          >
                            ▣
                          </span>
                        </span>
                        <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                          {c.title}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wide text-[var(--accent)]">
                          Cartridge · tap to mount
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove cartridge ${c.title} from the dock (its folder stays on the sidecar)`}
                        onClick={() => void unpinCartridge(c)}
                        className="mt-1 flex h-7 w-7 items-center justify-center rounded text-sm text-[var(--dim)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* The library feed: the windows feed's own design,
                swapped to the general-purpose apps while the orb
                wears the tool. The built-in cards are real
                working apps (LIBRARY_APPS in library.ts) —
                tapping one puts the app on the canvas, ready for
                the user to use and for the agent to operate.
                After them ride the windows the user saved into
                the library by dragging them onto the tool —
                restored and erased exactly like saved windows. */}
            {dockActive && !dockIconsHidden && dockMode === "library" && (
              <div
                className="pointer-events-auto absolute inset-x-0 bottom-32"
                aria-label="General-purpose library"
              >
                <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                  {LIBRARY_APPS.length === 0 &&
                  libraryWindows.length === 0 ? (
                    <div className="w-64 shrink-0 snap-center rounded-xl border border-dashed border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-3 shadow-lg">
                      <span className="flex items-center justify-center py-1">
                        <span aria-hidden className="text-4xl leading-none">
                          🔧
                        </span>
                      </span>
                      <p className="text-center text-xs font-bold leading-snug text-[var(--text)]">
                        The shelf is empty — for now
                      </p>
                      <p className="mt-1 text-center text-xs leading-snug text-[var(--dim)]">
                        This is where the general-purpose apps will
                        live — reusable tools the robot can pull
                        out and work with. Name the first ones and
                        they get built into this list.
                      </p>
                      <button
                        type="button"
                        aria-label="Back to your saved windows"
                        onClick={backToDockWindows}
                        className="mt-2.5 w-full rounded-full bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]"
                      >
                        Back to windows
                      </button>
                    </div>
                  ) : (
                    <>
                    {LIBRARY_APPS.map((app) => (
                      <div
                        key={app.id}
                        className="w-36 shrink-0 snap-center rounded-xl border border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg"
                      >
                        <button
                          type="button"
                          aria-label={`Open ${app.name} from the library`}
                          onClick={() => openLibraryApp(app)}
                          className="block w-full text-left"
                        >
                          <span className="flex items-center justify-center py-1.5">
                            <span
                              aria-hidden
                              className={`text-4xl leading-none ${app.anim !== "none" ? `ov-${app.anim}` : ""}`}
                              style={{ color: app.color }}
                            >
                              {app.glyph}
                            </span>
                          </span>
                          <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                            {app.name}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                            {app.blurb}
                          </span>
                        </button>
                      </div>
                    ))}
                    {/* The windows the user saved INTO the
                        library — dragged onto the tool. Same
                        card design as the saved windows: the
                        pre-generated thumbnail, tap to restore
                        it onto the canvas, × to erase it from
                        the library. */}
                    {libraryWindows.map((w) => (
                      <div
                        key={w.id}
                        className={`w-36 shrink-0 snap-center rounded-xl border bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg ${
                          linkedDock?.id === w.id
                            ? "border-[var(--accent)]"
                            : "border-[var(--border)]"
                        }`}
                      >
                        <button
                          type="button"
                          aria-label={`Restore ${cleanWindowName(w.name)} from the library`}
                          onClick={() => restoreDockWindow(w)}
                          className="block w-full text-left"
                        >
                          <span className="flex items-center justify-center py-1.5">
                            <span
                              aria-hidden
                              className={`text-4xl leading-none ${w.thumbAnim !== "none" ? `ov-${w.thumbAnim}` : ""}`}
                              style={{ color: w.thumbColor }}
                            >
                              {w.thumbGlyph}
                            </span>
                          </span>
                          <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                            {cleanWindowName(w.name)}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                            {new Date(w.createdAt).toLocaleDateString(
                              undefined,
                              { month: "short", day: "numeric" },
                            )}{" "}
                            · saved by you · tap to open
                          </span>
                          {linkedDock?.id === w.id && (
                            <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wide text-[var(--accent)]">
                              Open now · edits save here
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${cleanWindowName(w.name)} from the library`}
                          onClick={() => deleteDockMutation.mutate(w.id)}
                          className="mt-1 flex h-7 w-7 items-center justify-center rounded text-sm text-[var(--dim)]"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* The orb itself. In the full machine, tap to
                activate it and scroll the saved windows; tap it
                again and the dock's icons hide, tap once more
                and they come back — the orb is the toggle and
                stays visible while the machine is up. While the
                orb is displayed but NOT selected (no list up),
                swiping up on it only flips its FORM: the orb
                becomes the tool, displayed, no list opened — a
                tiny "swipe" hint rides underneath it in that
                state. In LIBRARY mode the orb wears its other
                form: a wrench on an amber glow — the orb turned
                into a tool. Tapping the tool opens the library;
                tapping it again puts the library away, back to
                the tool displayed; and a swipe up on the tool
                flips it back into the orb. The mode itself
                is saved, so the dock reopens wearing whichever
                form it was left in. While a
                window is being dragged it only peeks — it takes
                no touches, the drag owns the finger. The orb is
                never dragged — the windows are what move. (The
                dockResting branches below are inert now: the
                dock starts dismissed and every close dismisses
                it, so the orb is never rendered at rest.) */}
            <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-1.5">
              <button
                ref={orbRef}
                type="button"
                aria-label={
                  dockOpen
                    ? dockMode === "library"
                      ? dockActive && !dockIconsHidden
                        ? "Put the library away — back to the tool, still displayed"
                        : "Open the library — or swipe up to turn the tool back into the orb"
                      : dockIconsHidden
                        ? "Show the dock's icons — or swipe up for the tool library"
                        : dockActive
                          ? "Hide the dock's icons"
                          : "Activate the slot machine to scroll your saved windows — or swipe up to turn the orb into the tool"
                    : dockResting
                      ? "Open the orb dock — the slot machine with your saved windows"
                      : "Orb dock — drag the window's icon here to save it"
                }
                aria-pressed={dockOpen ? !dockIconsHidden : undefined}
                onPointerDown={onOrbPointerDown}
                onPointerMove={onOrbPointerMove}
                onPointerUp={onOrbPointerEnd}
                onPointerCancel={onOrbPointerEnd}
                onClick={() => {
                  // A swipe up just flipped the orb's form:
                  // the click trailing the swipe's release is
                  // not a tap.
                  if (orbSwipeFiredRef.current) {
                    orbSwipeFiredRef.current = false;
                    return;
                  }
                  if (!dockOpen) {
                    // At rest on an empty canvas: the tap opens
                    // the machine.
                    if (dockResting) openDock();
                    return;
                  }
                  if (dockMode === "library") {
                    if (!orbFeedShowing) {
                      // The tool displayed but unselected (the
                      // dock reopened in its saved library mode,
                      // or a swipe just flipped the orb into
                      // it): the tap opens the library's list,
                      // like the orb's tap brings the windows up.
                      setDockActive(true);
                      setDockIconsHidden(false);
                      setNotice({
                        kind: "ok",
                        text: "The library is up — tap an app to bring it out, or tap the tool to put the library away.",
                      });
                      return;
                    }
                    // The tool's tap while its list is up: the
                    // library is put away and the dock returns
                    // to the tool, displayed and unselected —
                    // so the swipe is armed again and a swipe
                    // up flips it back into the orb. (The way
                    // back to the windows LIST from here is
                    // that swipe, then a tap on the orb.)
                    setDockActive(false);
                    setNotice({
                      kind: "ok",
                      text: "The library is put away — the tool stays. Swipe up on it to turn it back into the orb, or tap it to open the library again.",
                    });
                    return;
                  }
                  if (dockIconsHidden) {
                    // Toggled back on: the icons reappear and
                    // the machine is live again.
                    setDockIconsHidden(false);
                    setDockActive(true);
                    setNotice({
                      kind: "ok",
                      text:
                        dockWindows.length > 0
                          ? "Icons are back — scroll the saved windows and tap one to bring it back."
                          : "Icons are back.",
                    });
                    return;
                  }
                  if (dockActive) {
                    // The icons toggle: hide them, keep the orb.
                    setDockIconsHidden(true);
                    setNotice({
                      kind: "ok",
                      text: "Icons hidden — tap the orb to bring them back.",
                    });
                    return;
                  }
                  setDockActive(true);
                  setNotice({
                    kind: "ok",
                    text:
                      dockWindows.length > 0
                        ? "The machine is live — scroll the saved windows and tap one to bring it back. Tap the orb again to hide the icons."
                        : "The machine is live — no saved windows yet. Drag the window's icon into the orb to save the first one.",
                  });
                }}
                className={`relative flex touch-none items-center justify-center rounded-full ${
                  dockOpen
                    ? "pointer-events-auto h-24 w-24"
                    : dockPeek
                      ? "h-16 w-16"
                      : "pointer-events-auto h-16 w-16"
                }`}
                style={{
                  background:
                    dockMode === "library"
                      ? "radial-gradient(circle at 35% 32%, #ffeec2 0%, #ffb02e 34%, #8a5a10 68%, #241a03 100%)"
                      : "radial-gradient(circle at 35% 32%, #b8ffd0 0%, #3dff73 34%, #1d5c33 68%, #0a2013 100%)",
                  boxShadow:
                    dockMode === "library"
                      ? dockActive
                        ? "0 0 44px rgba(255,176,46,0.75), inset 0 0 22px rgba(0,0,0,0.45)"
                        : "0 0 26px rgba(255,176,46,0.45), inset 0 0 22px rgba(0,0,0,0.45)"
                      : dockActive
                        ? "0 0 44px rgba(61,255,115,0.75), inset 0 0 22px rgba(0,0,0,0.45)"
                        : "0 0 26px rgba(61,255,115,0.45), inset 0 0 22px rgba(0,0,0,0.45)",
                  animation:
                    dockActive || dockPeek
                      ? "track-pulse 1.2s ease-in-out infinite"
                      : undefined,
                }}
              >
                {dockMode === "library" ? (
                  <span aria-hidden className="text-5xl leading-none">
                    🔧
                  </span>
                ) : (
                  <span
                    aria-hidden
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(4,12,6,0.55)] font-mono text-[10px] font-bold uppercase tracking-widest text-[#d9ffe4]"
                  >
                    Dock
                  </span>
                )}
              </button>
              {/* The discoverability hint for the way in: while
                  the orb (or the tool) sits displayed but
                  unselected, the swipe up is armed, and this
                  tiny line underneath says so. It goes away the
                  moment a list is up — the swipe is not armed
                  while the machine is displaying its windows. */}
              {orbSwipeArmed && (
                <p
                  aria-hidden
                  className="rounded-full bg-[rgba(6,10,7,0.7)] px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dim)]"
                >
                  ↑ swipe
                </p>
              )}
              <p className="rounded-full bg-[rgba(6,10,7,0.85)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dim)]">
                {dockOpen
                  ? dockMode === "library"
                    ? orbFeedShowing
                      ? "Library — tap the tool to put it away"
                      : "Library — tap the tool to open it"
                    : dockIconsHidden
                      ? "Icons hidden — tap the orb"
                      : dockActive
                        ? `${dockWindows.length} saved ${dockWindows.length === 1 ? "window" : "windows"}`
                        : "Tap the orb to scroll"
                  : dockPeek
                    ? dockMode === "library"
                      ? "Tool library — drop the icon in to save"
                      : "Orb dock — drop the icon in to save"
                    : dockWindows.length > 0
                      ? `${dockWindows.length} saved ${dockWindows.length === 1 ? "window" : "windows"} — tap the orb`
                      : "Orb dock"}
              </p>
            </div>
          </div>
        )}
    </>
  );
}
