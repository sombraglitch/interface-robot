// useDock — the orb dock (slot machine) and its second list,
// the general-purpose library, as one hook. Extracted verbatim
// from App() (2026-12-14 cleanup, first hooks slice): the state,
// effects, mutations and handlers below are the dock section
// App() used to hold inline, moved without behavior change.
// App() calls the hook at the exact spot the section sat, so
// hook and effect order are unchanged, and destructures the
// returned names under their original identifiers.
//
// What the dock needs from the rest of App() arrives as deps:
// the canvas slots (read, mirrored in a ref, and written on
// restore / put-away), the canvas-memory query's data (the
// stored dock link the re-link effect takes up on load), the
// persist funnel and its refs, the tab strip's forward handle
// (restoring / putting away opens and closes tabs through
// it), the pinch view (scale + reset), whether the intro has
// settled, the notice setter, and the voice flag. Everything
// else — open/closed, mode, the saved-windows query, the dock
// link, thumbnails, save / restore / delete / auto-sync — is
// the dock's own and lives here.
import {
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import {
  DOCK_COMMAND_EVENT,
  dockCommandMeta,
  type DockCommandId,
} from "./dock-commands";
import {
  EMPTY_SLOTS,
  type Notice,
  type OverlaySlots,
} from "./app-shared";
import {
  cleanWindowName,
  deriveDockThumb,
  DOCK_ANIMS,
  type DockAnim,
  type DockThumb,
  isDockStatusSummary,
} from "./dock";
import { loadDockMode, saveDockMode } from "./settings";
import { speakVoice } from "./voice";
import { MOUNT_CARTRIDGE_EVENT, SIDECAR } from "./cartridge-mount";

/** One pinned cartridge on the sidecar shelf, as the dock shows it:
 *  a game in the console — its folder is the truth, `pinned` in the
 *  registry is what puts it in the dock. */
export type DockCartridge = {
  id: string;
  title: string;
  kind: string;
  pinned: boolean;
};

/** The tab strip's forward handle, as the dock uses it: open
 *  windows live in tabs (the tab strip section in App.tsx),
 *  and the dock / library code — restoring a saved window,
 *  opening a library app, putting a window away — opens and
 *  closes tabs through this ref, which the tab section fills
 *  in once it mounts. */
export interface DockTabsApi {
  /** Open a window as a tab: stash the current window in its
   *  own tab, put this one on the canvas as the active tab.
   *  A window already open in a tab (same dock row / same
   *  library app) just switches to that tab instead. */
  openWindow: (w: {
    name: string;
    slots: OverlaySlots;
    dockWindowId: number | null;
    libraryId: string | null;
    /** Build-log line for the canvas memory save, when the
     *  open should be logged like the single-window opens
     *  were ("Restored … from the orb dock."). */
    summary?: string;
  }) => "active" | "switched" | "opened" | "full";
  /** Close the ACTIVE tab (its window leaves the canvas):
   *  the most recently used remaining tab takes its place,
   *  or the canvas empties when none is left. Used when the
   *  active window is put away into the dock, erased from
   *  its icon, or cleared off the screen. Returns false when
   *  no tab was tracking the canvas (the caller then does
   *  its plain single-window clear). */
  closeActiveTab: (opts?: { summary?: string }) => boolean;
  /** Forget every tab (the canvas memory was wiped). */
  clearAllTabs: () => void;
}

/** One saved dock row, as listDockWindows returns it. */
export type DockWindowEntry = ApiResponse<
  typeof api,
  "listDockWindows"
>["entries"][number];

/** Everything useDock reads or writes outside itself. */
export interface UseDockDeps {
  /** The canvas window's three overlay code slots. */
  slots: OverlaySlots;
  slotsRef: RefObject<OverlaySlots>;
  setSlots: Dispatch<SetStateAction<OverlaySlots>>;
  /** The canvas-memory query's data: carries the dock link
   *  stored beside the slots, for the re-link on load. */
  canvasMemoryData:
    | ApiResponse<typeof api, "getCanvasMemory">
    | undefined;
  /** The dock-link id mirror persistSlots reads, so every
   *  canvas-memory save carries the link. setDockLink (in
   *  the hook) is its one writer. */
  linkedDockIdRef: RefObject<number | null>;
  /** The overlay pinch view: its scale drives the
   *  pinch-to-icon trigger; reset snaps it home. */
  viewScalePct: number;
  resetView: () => void;
  /** The dock shows only once the boot-up intro settles. */
  introDone: boolean;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  tabsApiRef: RefObject<DockTabsApi | null>;
  /** Marks an explicit empty-canvas save (a put-away with no
   *  tab tracking the window) so the persist guard lets the
   *  empty canvas overwrite the saved one. */
  explicitEmptySaveRef: RefObject<boolean>;
  persistSlots: (next: OverlaySlots, summary?: string) => void;
  /** The agent's build log, newest first — a saved window's
   *  name comes from its newest real build entry. */
  creationsRef: RefObject<readonly { summary: string }[]>;
  voiceOnRef: RefObject<boolean>;
}

export function useDock(deps: UseDockDeps) {
  const {
    slots,
    slotsRef,
    setSlots,
    canvasMemoryData,
    linkedDockIdRef,
    viewScalePct,
    resetView,
    introDone,
    setNotice,
    tabsApiRef,
    explicitEmptySaveRef,
    persistSlots,
    creationsRef,
    voiceOnRef,
  } = deps;
  const queryClient = useQueryClient();

  // ---- The orb dock (slot machine) ----
  // The dock STAYS HIDDEN until it is tapped: its only
  // standing presence on the stage is its side chip on the
  // left edge — the mirror of the camera chip on the right,
  // for balance. Nothing of the dock itself sits on the stage
  // uninvited: there is no resting orb on an empty canvas
  // (there used to be, and removing it took a chip double-tap
  // — the × close didn't dismiss it, so it kept coming back).
  // Tapping the chip raises the machine right there; closing
  // the machine by ANY route (the chip again, its × button, a
  // command, a restore, a put-away) puts it fully away again
  // — dismissed (dockChipHidden), just the chip, until the
  // chip is tapped again. The menu's Window dock button and
  // chat/voice commands raise it the same deliberate way. Two
  // transient moments remain, both from the user's own
  // gestures:
  //   · a window is being DRAGGED (a pan or a pinch moving it) —
  //     the orb peeks up for the length of the drag;
  //   · a window is pinched SMALL — below ~60% it turns into
  //     its icon (the mini card below, wearing the thumbnail
  //     pre-generated when the window was created) and the full
  //     machine opens around it (raising the dock clears the
  //     dismissal too — an icon was just created, so the dock
  //     appears automatically). Inside the machine: the current window rides as its icon
  // card; dropping the card on the orb saves the window's JSON
  // and puts the window away (the canvas clears, explicitly).
  // A window that was pinched small into its icon also wears a
  // little × on the card — the same erase concept as the × on
  // a saved window inside the dock: tapping it erases the
  // window right there (discarded, never saved), so the user
  // never has to ask for a window they don't like to be
  // removed.
  // If the icon is NOT put away, the window comes back: close
  // the machine, or pinch the window back up past ~130%, and it
  // stands on the canvas again at full size, unsaved — resizing
  // undoes the shrink. Tapping the orb ACTIVATES the machine:
  // the saved windows line up as a sideways feed the user
  // scrolls through like any feed, each showing its
  // pre-generated animated thumbnail; tapping a window restores
  // it from its JSON. A window left on the screen just stays —
  // no save needed — and restoring the window that is already
  // open says so instead of duplicating it. The orb is also the
  // icons toggle: with the machine live, tapping the orb hides
  // the dock's icons (the saved-window cards and the current
  // window's icon card) and tapping it again brings them back —
  // the orb itself always stays visible.
  //
  // The dock's SECOND list — the general-purpose library —
  // rides the same machine: swiping up on the displayed,
  // unselected orb switches the machine to library mode
  // (dockMode): the orb turns into a tool (a wrench on an
  // amber glow) — displayed only; the library's list itself
  // opens on the tool's tap, and tapping the tool again puts
  // the list away, back to the tool displayed. A swipe up on
  // the displayed tool flips it back into the orb. The mode
  // is saved, so the dock reopens in the form it was left in.
  // The library's
  // apps (LIBRARY_APPS in library.ts) are real working apps —
  // tapping one puts it on the canvas, and the agent can
  // operate each one through the library channel.
  const [dockOpen, setDockOpen] = useState(false);
  const [dockActive, setDockActive] = useState(false);
  const [dockIconsHidden, setDockIconsHidden] = useState(false);
  // Which of the dock's two lists the machine is showing:
  // "windows" — the saved windows, the dock's home list — or
  // "library" — the general-purpose library. In library mode
  // the orb itself turns into a tool, and tapping the tool
  // returns the windows list. The way IN is a swipe: with the
  // orb displayed but the machine not selected (the windows
  // aren't up), swiping up on the orb flips it into the tool —
  // nothing else uses that gesture while the orb just sits
  // there. The mode is a SAVED state (loadDockMode /
  // saveDockMode): raising or closing the dock no longer
  // resets it, so the dock reopens in the mode it was left in,
  // and the dock chip wears the mode's icon — orb or tool —
  // while the dock is away.
  const [dockMode, setDockMode] = useState<"windows" | "library">(
    () => loadDockMode(),
  );
  useEffect(() => {
    saveDockMode(dockMode);
  }, [dockMode]);
  // The dock dismissed: the machine is shut and nothing of
  // the dock shows but its chip on the stage's left edge.
  // This is the dock's state from the moment the app loads —
  // the dock stays hidden until the chip is tapped — and
  // every close returns it here (closeDock dismisses too),
  // so the dock never sits on the stage waiting to be
  // removed. Raising the dock (openDock) is the only way out.
  const [dockChipHidden, setDockChipHidden] = useState(true);
  const [miniDrag, setMiniDrag] = useState<{ x: number; y: number } | null>(
    null,
  );
  const miniDragRef = useRef<{
    pointerId: number;
    dx: number;
    dy: number;
  } | null>(null);
  const orbRef = useRef<HTMLButtonElement | null>(null);
  const dockLatchRef = useRef(false);
  const dockSaveBusyRef = useRef(false);
  const dockWindowsQuery = useQuery({
    queryKey: ["dockWindows"],
    queryFn: () => api.listDockWindows({ limit: 60 }),
  });
  // The dock's saved rows, split by the list each was filed
  // into: dockWindows is the saved-windows list (dropped on
  // the orb); libraryWindows is what was dropped on the tool —
  // those ride the library feed beside the built-in apps. The
  // ref holds ALL rows: lookups by id or title (a thumbnail
  // change, an open-by-name) don't care which list a window
  // lives in.
  const allDockEntries: DockWindowEntry[] =
    dockWindowsQuery.data?.entries ?? [];
  const dockWindows: DockWindowEntry[] = allDockEntries.filter(
    (e) => e.list !== "library",
  );
  const libraryWindows: DockWindowEntry[] = allDockEntries.filter(
    (e) => e.list === "library",
  );
  const dockWindowsRef = useRef<DockWindowEntry[]>([]);
  dockWindowsRef.current = allDockEntries;
  const dockHasWindow = !!(slots.html || slots.css || slots.js);

  // ---- Cartridges in the dock (proving slice, roadmap Phase 2) ----
  // The sidecar is the console; pinned cartridge folders are the
  // games on its shelf, and the dock feed shows them beside the
  // saved windows. Tapping one mounts it (the cartridge view's
  // sandboxed iframe, via MOUNT_CARTRIDGE_EVENT); its × unpins it
  // from the dock (the folder stays on disk). Dragging a window
  // icon into the orb still saves the SQL dock row exactly as
  // before — and, for a NEW save, also writes the window as a
  // pinned cartridge folder, so the drag-to-dock gesture proves
  // both stores side by side. Linked-window updates stay
  // dock-row-only for now (the folder keeps the first-saved copy).
  const [pinnedCartridges, setPinnedCartridges] = useState<DockCartridge[]>(
    [],
  );
  const refreshPinnedCartridges = useCallback(async () => {
    try {
      const res = await fetch(`${SIDECAR}/api/cartridges`);
      if (!res.ok) return;
      const body = (await res.json()) as { cartridges?: DockCartridge[] };
      setPinnedCartridges(
        (body.cartridges ?? []).filter(
          (c) => c.pinned && !c.id.startsWith("_"),
        ),
      );
    } catch {
      // Sidecar down: the dock simply shows no cartridges.
    }
  }, []);
  useEffect(() => {
    if (dockOpen) void refreshPinnedCartridges();
  }, [dockOpen, refreshPinnedCartridges]);

  /** Take a cartridge out of the dock (unpin). The folder and its
   *  state stay on the sidecar; it just leaves the dock shelf. */
  const unpinCartridge = useCallback(
    async (c: DockCartridge) => {
      try {
        const res = await fetch(`${SIDECAR}/api/cartridge/${encodeURIComponent(c.id)}/pin`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pinned: false }),
        });
        if (!res.ok) throw new Error(`sidecar answered ${res.status}`);
        setNotice({
          kind: "ok",
          text: `Took “${c.title}” out of the dock — its cartridge folder stays on the sidecar.`,
        });
      } catch (e) {
        setNotice({
          kind: "err",
          text: e instanceof Error ? e.message : "Couldn't unpin that cartridge.",
        });
      }
      await refreshPinnedCartridges();
    },
    [refreshPinnedCartridges, setNotice],
  );

  // The current window's dock icon + thumbnail animation,
  // PRE-GENERATED the moment the window is created (and remade
  // whenever its code changes) — never at save time — so every
  // window is ready to be put away from the moment it exists,
  // just in case the user docks it. The icon card wears this;
  // saving stores this very thumbnail with the window's JSON.
  const [windowThumb, setWindowThumb] = useState<DockThumb | null>(null);
  const windowThumbRef = useRef<DockThumb | null>(null);
  // The window on the canvas arrived by restoring this saved
  // window, and its slots are still exactly the restored ones:
  // its title is the saved window's own title, so saving it
  // again keeps that title instead of picking a name out of the
  // build log — whose newest entry at that moment is the
  // restore itself, a status line, not a title.
  const restoredNameRef = useRef<{
    name: string;
    slots: OverlaySlots;
  } | null>(null);
  // The dock LINK: when the canvas window was restored from the
  // dock, it remembers which dock row it came from (the row's id
  // and the window's own title). While the link lives, the
  // window IS that saved window — edits to it update the row by
  // themselves (the auto-sync effect below writes them through
  // updateDockWindow, the same update-by-id path shape as the
  // thumbnail update), and putting it away updates the row
  // instead of saving a second copy. The window keeps one
  // identity, so anything later attached to a window — comments,
  // for instance — attaches to the right row instead of
  // splitting across duplicates. A window that was never saved
  // has no link and still saves as new. dockSyncedRef holds the
  // slots the linked row is known to hold, so the sync only
  // fires on a real change. The link ends when the window
  // leaves the canvas (put away, erased, cleared), when another
  // window is restored over it, or when its row turns out to be
  // gone from the dock.
  //
  // The link is DURABLE now, not just session state: every
  // canvas-memory save carries it to the server (linkedDockIdRef,
  // up by the persist funnel), it is stored with the slots, and
  // the re-link effect below restores it on load — so closing
  // and reopening the app no longer unlinks the window and
  // silently strands its later edits off the dock. linkedDock
  // (state) mirrors the ref for the dock UI, which tells the
  // truth about a linked window: its card in the feed wears an
  // "open now" marker, and its icon card says the window is
  // saved and updating itself instead of "drag into the orb to
  // save" — the instruction that made an already-saved
  // enhancement look unsaved. setDockLink is the one writer of
  // all three mirrors.
  const linkedDockRef = useRef<{ id: number; name: string } | null>(
    null,
  );
  const [linkedDock, setLinkedDock] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const dockSyncedRef = useRef<OverlaySlots | null>(null);
  const setDockLink = useCallback(
    (link: { id: number; name: string } | null) => {
      linkedDockRef.current = link;
      linkedDockIdRef.current = link?.id ?? null;
      setLinkedDock(link);
    },
    [],
  );

  // Re-link on load: the canvas memory came back with a dock
  // link stored beside the slots (the window was restored from
  // the dock in an earlier session and never left the canvas).
  // Once the dock list has loaded too, take the link up again —
  // the row's own slots are what it is known to hold, so if the
  // canvas moved past them (a sync was still in flight when the
  // app closed), the auto-sync effect writes the canvas version
  // through and the row catches up by itself. A stored link
  // whose row is gone from the dock is simply dropped. Runs
  // once the decision can actually be made — the canvas memory
  // and the dock list load independently, and the saved slots
  // land on the canvas a render after the memory does, so the
  // effect keys off the slots themselves and only marks itself
  // done once it has seen the window it is linking; a link the
  // user makes this session (a restore) is already in the ref
  // and is left alone.
  const dockRelinkRef = useRef(false);
  useEffect(() => {
    if (dockRelinkRef.current) return;
    if (linkedDockRef.current) {
      dockRelinkRef.current = true;
      return;
    }
    const mem = canvasMemoryData;
    if (!mem) return;
    const dockId = mem.dockWindowId;
    if (dockId == null) {
      dockRelinkRef.current = true;
      return;
    }
    const wins = dockWindowsQuery.data?.entries;
    if (!wins) return;
    if (!slots.html && !slots.css && !slots.js) return;
    dockRelinkRef.current = true;
    const entry = wins.find((w) => w.id === dockId);
    if (!entry) return;
    let parsed: OverlaySlots | null = null;
    try {
      const p = JSON.parse(entry.slotsJson) as Partial<OverlaySlots>;
      if (
        typeof p.html === "string" &&
        typeof p.css === "string" &&
        typeof p.js === "string"
      ) {
        parsed = { html: p.html, css: p.css, js: p.js };
      }
    } catch {
      parsed = null;
    }
    if (!parsed) return;
    const displayName = cleanWindowName(entry.name) || "Canvas window";
    setDockLink({ id: entry.id, name: displayName });
    dockSyncedRef.current = parsed;
    restoredNameRef.current = { name: displayName, slots: parsed };
  }, [canvasMemoryData, dockWindowsQuery.data, slots, setDockLink]);
  useEffect(() => {
    const next = dockHasWindow ? deriveDockThumb(slots) : null;
    windowThumbRef.current = next;
    setWindowThumb(next);
  }, [slots, dockHasWindow]);

  // The window shrunk into its icon: pinched below the icon
  // threshold, the window itself leaves the stage and only its
  // icon card remains, ready to be dropped into the orb. It
  // turns back into a normal window when the machine closes
  // without it being put away, or when the user pinches it back
  // up big again.
  const [windowIsIcon, setWindowIsIcon] = useState(false);
  // True while a stage drag (a pan, or a pinch in motion) is
  // moving the window — the dock peeks up for the drag.
  const [windowDragging, setWindowDragging] = useState(false);
  const setWindowDraggingRef = useRef(setWindowDragging);
  setWindowDraggingRef.current = setWindowDragging;

  const openDock = useCallback(() => {
    resetView();
    setDockActive(false);
    setDockIconsHidden(false);
    // The dock opens in the mode it was left in — the mode is
    // a saved state (orb/windows or tool/library), not a thing
    // raising the dock resets. It opens unselected either way:
    // the orb (or the tool) displayed, its list one tap away —
    // or, one swipe up, the other form displayed instead.
    // However the machine is raised — the chip, the menu, a
    // command, a pinch — any chip dismissal is over.
    setDockChipHidden(false);
    setMiniDrag(null);
    miniDragRef.current = null;
    setDockOpen(true);
  }, [resetView]);

  const closeDock = useCallback(() => {
    setDockOpen(false);
    setDockActive(false);
    setDockIconsHidden(false);
    // The mode is NOT reset here: it is the dock's saved
    // state, so the dock comes back as the orb or as the tool
    // exactly as it was left, and the chip keeps wearing the
    // mode's icon while the dock is away.
    setMiniDrag(null);
    miniDragRef.current = null;
    // Closing ALWAYS puts the dock fully away — dismissed,
    // just its chip — however it was closed (its × button, the
    // chip, a command, a restore, a put-away). It stays hidden
    // until the chip is tapped again; nothing of it reappears
    // on its own. (Before this, closeDock left the dismissal
    // off, so on an empty canvas the resting orb came straight
    // back and only a chip double-tap could remove it.)
    setDockChipHidden(true);
    // Closing the machine without putting the icon away puts
    // the window back: it stands on the canvas again, normal
    // size, unsaved.
    setWindowIsIcon(false);
  }, []);

  /** Insert a cartridge into the console: mount it over the canvas
   *  and put the dock away, like a restore. Defined after closeDock
   *  (it uses it). */
  const mountCartridge = useCallback(
    (id: string) => {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("cartridge", id);
        window.history.replaceState(null, "", url.toString());
      } catch {}
      window.dispatchEvent(
        new CustomEvent(MOUNT_CARTRIDGE_EVENT, { detail: id }),
      );
      closeDock();
    },
    [closeDock],
  );

  /** The side chip's tap: with the machine open it puts the
   *  dock away — closeDock dismisses it, so the dock goes back
   *  to being just the chip on the left edge. With the machine
   *  shut it raises the dock right there, in the chip's place. */
  const toggleDockChip = useCallback(() => {
    if (dockOpen) {
      closeDock();
      return;
    }
    openDock();
  }, [dockOpen, closeDock, openDock]);

  /** The menu / chat / voice route into the library — the
   *  gesture route is the swipe up on the displayed orb (see
   *  the orb's swipe handlers below): raise the dock straight
   *  into its second list, the general-purpose library. The
   *  orb turns into a tool and the feed swaps to the library's
   *  cards, same design as the saved windows. */
  const openLibrary = useCallback(() => {
    openDock();
    setDockMode("library");
    setDockActive(true);
    setDockIconsHidden(false);
  }, [openDock]);

  /** Straight back to the saved windows: the orb form and
   *  its list, the machine still live. This is the typed /
   *  voice command route and the empty library shelf's button
   *  — NOT the tool's tap anymore: tapping the tool while its
   *  list is up just puts the library away (see the orb's
   *  click handler), leaving the tool displayed so the swipe
   *  can flip it back into the orb. */
  const backToDockWindows = useCallback(() => {
    setDockMode("windows");
    setDockActive(true);
    setDockIconsHidden(false);
  }, []);

  // The dock dispatch seam: view-only commands by id (dock.open/close/
  // library/windows), the same CustomEvent shape the terminal window and
  // chip wrangler use. The orb, voice, or ask bar can raise the dock here.
  const runDockCommandRef = useRef<(id: DockCommandId) => void>(() => {});
  runDockCommandRef.current = (id) => {
    // A command opens the dock SHOWING its list (the chip tap opens it
    // unselected, one tap away — a spoken "open the dock" must visibly
    // raise the windows, or it reads as nothing happened).
    if (id === "dock.open") {
      openDock();
      setDockActive(true);
      setDockIconsHidden(false);
    }
    else if (id === "dock.close") closeDock();
    else if (id === "dock.library") openLibrary();
    else if (id === "dock.windows") {
      openDock();
      backToDockWindows();
    }
  };
  useEffect(() => {
    const onDockCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!dockCommandMeta(detail.command)) return;
      runDockCommandRef.current(detail.command as DockCommandId);
    };
    window.addEventListener(DOCK_COMMAND_EVENT, onDockCommand);
    return () => window.removeEventListener(DOCK_COMMAND_EVENT, onDockCommand);
  }, []);

  // ---- Swipe up on the orb: flip its form, nothing more ----
  // The gesture the user designed, refined by their follow-up:
  // while the orb is DISPLAYED but the machine is not selected
  // — no list is up — nothing else uses a swipe on it, so
  // swiping up flips ONLY its form: the orb becomes the tool,
  // displayed, the library NOT opened; the tool becomes the
  // orb again the same way. The mode switches (and saves — see
  // the dockMode persistence above) and the chip icon follows,
  // but no list comes up: opening a list is the TAP's job (tap
  // the tool and the library opens; tap it again and the
  // library is put away, back to the tool displayed — so the
  // swipe is armed again and the forms flip back and forth).
  // Once the machine is selected and displaying its list, the
  // swipe is NOT armed — the feed owns the vertical gesture
  // there. A tiny "swipe" hint rides underneath the orb while
  // the gesture is armed, so the way in is discoverable. The
  // pointer handlers live on the orb button; a fired swipe
  // swallows the click the release would otherwise produce
  // (orbSwipeFiredRef), so the flip never also toggles the
  // icons.
  const orbSwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    fired: boolean;
  } | null>(null);
  const orbSwipeFiredRef = useRef(false);
  // The machine is "displaying its windows" only while the
  // feed is actually up: activated and not icons-hidden.
  const orbFeedShowing = dockActive && !dockIconsHidden;
  const orbSwipeArmed = dockOpen && !orbFeedShowing;

  // The swipe's whole job: swap the displayed form. No list
  // opens, nothing activates — the dock stays exactly as
  // unselected as it was, wearing the other form.
  const flipOrbForm = () => {
    if (dockMode === "windows") {
      setDockMode("library");
      setNotice({
        kind: "ok",
        text: dockHasWindow
          ? "The orb is a tool now — just displayed. Tap it to open the library, drag the window's icon into it to save the window there, or swipe up on it to turn it back into the orb."
          : "The orb is a tool now — just displayed. Tap it to open the library, or swipe up on it to turn it back into the orb.",
      });
    } else {
      setDockMode("windows");
      setNotice({
        kind: "ok",
        text: "The tool is the orb again — just displayed. Tap it to scroll your saved windows, or swipe up on it to turn it back into the tool.",
      });
    }
  };

  const onOrbPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!orbSwipeArmed) {
      orbSwipeRef.current = null;
      return;
    }
    // Capture the pointer so a quick flick that leaves the
    // orb's edge still reports its move events here.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // No capture available: moves on the orb itself still
      // reach the handler, which is enough for a short swipe.
    }
    orbSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      fired: false,
    };
  };
  const onOrbPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = orbSwipeRef.current;
    if (!s || s.pointerId !== e.pointerId || s.fired) return;
    const dy = e.clientY - s.startY;
    const dx = e.clientX - s.startX;
    if (dy > -44 || Math.abs(dy) <= Math.abs(dx)) return;
    s.fired = true;
    // The click this release produces must not also run the
    // orb's tap behavior.
    orbSwipeFiredRef.current = true;
    // The flip is display-only in both directions: orb →
    // tool, tool → orb. No list opens either way.
    flipOrbForm();
  };
  const onOrbPointerEnd = () => {
    orbSwipeRef.current = null;
  };

  // When the machine shows, and how much of it: the full machine
  // when it is open (the side chip, the menu, a command, a
  // pinch-small); the orb alone as a "peek" while a window is
  // being dragged. There is NO resting state anymore: the dock
  // starts dismissed and every close dismisses it, so
  // dockResting below can never come up — the dock stays hidden
  // (just its chip) until it is tapped, exactly as asked. The
  // peek never dims the stage or blocks its touches. And NONE
  // of it shows while the boot-up intro is playing: the dock
  // (like its side chip below) appears only once the intro
  // settles and the robot takes its perch — the intro owns the
  // stage until then.
  const dockPeek = !dockOpen && windowDragging && dockHasWindow;
  const dockResting = !dockOpen && !dockHasWindow && !dockChipHidden;
  const dockShown = introDone && (dockOpen || dockPeek || dockResting);

  // The linked window's filing: which of the dock's two lists
  // its row lives in, and whether that is the list currently
  // showing. The icon card's words depend on it — a window
  // already saved in the list on screen is "put away" by a
  // drop; a window saved in the OTHER list is MOVED here by
  // one (the put-away update re-files its row).
  const linkedEntry = linkedDock
    ? allDockEntries.find((e) => e.id === linkedDock.id)
    : undefined;
  const linkedHere =
    !!linkedEntry &&
    (linkedEntry.list === "library") === (dockMode === "library");

  // The pinch-to-shrink trigger: the view scale crossing below
  // 60% with a window on the canvas turns the window into its
  // icon and raises the dock around it (put it away); with no
  // window but saved windows waiting, the same pinch just
  // raises the dock (browse them). The latch keeps one gesture
  // from re-opening it after it is closed mid-gesture; it
  // re-arms when the view returns near full size.
  useEffect(() => {
    if (viewScalePct > 85) dockLatchRef.current = false;
  }, [viewScalePct]);
  useEffect(() => {
    if (dockOpen || dockLatchRef.current) return;
    if (viewScalePct > 60) return;
    if (!dockHasWindow && dockWindows.length === 0) return;
    dockLatchRef.current = true;
    if (dockHasWindow) setWindowIsIcon(true);
    openDock();
    setNotice({
      kind: "ok",
      text: dockHasWindow
        ? "Your window shrank into its icon — drag the icon into the orb to save it, tap the × on the icon to erase it, or close the dock (or pinch it back up) and it turns back into your window."
        : "The orb dock is up — tap the orb to scroll your saved windows.",
    });
  }, [viewScalePct, dockOpen, dockHasWindow, dockWindows.length, openDock]);

  // Resizing back up undoes the icon: with the window riding as
  // its icon, a pinch back out past ~130% stands it on the
  // canvas again at normal size and closes the machine — it was
  // never put away, so it was never saved. (Opening the machine
  // snaps the view home to 100%, so only a deliberate pinch-out
  // past home can cross this line.)
  useEffect(() => {
    if (!windowIsIcon || !dockOpen) return;
    if (viewScalePct < 130) return;
    resetView();
    closeDock();
    setNotice({
      kind: "ok",
      text: linkedDockRef.current
        ? "Back to a full window — it's saved in the dock, and edits keep updating it there."
        : "Back to a full window — it stays on the canvas, unsaved.",
    });
  }, [viewScalePct, windowIsIcon, dockOpen, resetView, closeDock]);

  // An icon with no window under it is nothing: when the canvas
  // empties (the window was put away, or cleared), the icon
  // state goes with it.
  useEffect(() => {
    if (!dockHasWindow && windowIsIcon) setWindowIsIcon(false);
  }, [dockHasWindow, windowIsIcon]);

  /** A name for the window being saved — its thumbnail title.
   *  A window restored from the dock and still untouched keeps
   *  its saved title. Otherwise the newest build-log entry that
   *  is actually a build (what the agent last made) names it —
   *  dock status entries ("Restored …", "Put … away", "Erased
   *  …") are skipped, because they say what happened to a
   *  window, never what it is; naming a window from them is
   *  what once filled a saved thumbnail with "restored,
   *  restored, restored". Failing the log, the window's own
   *  visible text names it. */
  const dockWindowName = useCallback((): string => {
    const restored = restoredNameRef.current;
    if (
      restored &&
      restored.slots.html === slotsRef.current.html &&
      restored.slots.css === slotsRef.current.css &&
      restored.slots.js === slotsRef.current.js
    ) {
      return restored.name;
    }
    for (const c of creationsRef.current) {
      const s = c.summary.trim();
      if (!s || isDockStatusSummary(s)) continue;
      const name = cleanWindowName(s)
        .replace(/[.!\s]+$/, "")
        .slice(0, 60);
      if (name) return name;
    }
    const text = slotsRef.current.html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return text ? text.slice(0, 40) : "Canvas window";
  }, []);

  const saveDockMutation = useMutation({
    mutationFn: async (vars: {
      name: string;
      slots: OverlaySlots;
      thumb: DockThumb;
      // The dock row this window is linked to (it was restored
      // from that row), or null for a window that was never
      // saved. A linked window UPDATES its row — the same
      // update-by-id path shape as the thumbnail update — while
      // an unlinked one is inserted as a new saved window.
      id: number | null;
      // Which of the dock's two lists the window is filed
      // into: where it was dropped — the orb ("windows") or
      // the tool ("library"). A linked window dropped on the
      // other form MOVES lists with its update.
      list: "windows" | "library";
    }) => {
      const payload = {
        name: vars.name,
        slotsJson: JSON.stringify(vars.slots),
        thumbGlyph: vars.thumb.glyph,
        thumbColor: vars.thumb.color,
        thumbAnim: vars.thumb.anim,
      };
      const saved =
        vars.id != null
          ? await api.updateDockWindow({
              id: vars.id,
              list: vars.list,
              ...payload,
            })
          : await api.saveDockWindow({ list: vars.list, ...payload });
      // Proving slice: a NEW dock save also lands as a pinned
      // cartridge folder on the sidecar, so drag-to-dock writes
      // both stores. Best-effort — the dock row already saved;
      // a sidecar failure is reported, never fatal. Linked
      // updates skip this (see the cartridge block above).
      let cartridgeId: string | null = null;
      let cartridgeFailed = false;
      if (vars.id == null) {
        try {
          const res = await fetch(`${SIDECAR}/api/cartridges`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              title: vars.name,
              kind: vars.list === "library" ? "tool" : "window",
              slots: vars.slots,
              pinned: true,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as {
            id?: string;
          };
          if (!res.ok || !body.id) throw new Error("sidecar refused");
          cartridgeId = body.id;
        } catch {
          cartridgeFailed = true;
        }
      }
      return { saved, cartridgeId, cartridgeFailed };
    },
    onSuccess: (data, vars) => {
      dockSaveBusyRef.current = false;
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
      if (data.cartridgeId) void refreshPinnedCartridges();
      // The window now lives in the dock row alone — the canvas
      // copy is gone, so the link goes with it.
      setDockLink(null);
      dockSyncedRef.current = null;
      // Put away: the window leaves the screen into the dock.
      // With tabs, that closes the window's tab — the most
      // recently used other tab takes the canvas, or the canvas
      // empties when it was the only tab (an explicit clear, so
      // the empty canvas is what gets saved to canvas memory —
      // the window now lives in the dock, and only there). The
      // tab section does that swap; without a tab tracking the
      // window, the plain clear below is the same put-away the
      // single window always had.
      const putAwaySummary =
        vars.list === "library"
          ? `Put “${vars.name}” away in the tool library.`
          : `Put “${vars.name}” away in the orb dock.`;
      const viaTabs = tabsApiRef.current?.closeActiveTab({
        summary: putAwaySummary,
      });
      if (!viaTabs) {
        explicitEmptySaveRef.current = true;
        setSlots(EMPTY_SLOTS);
        persistSlots(EMPTY_SLOTS, putAwaySummary);
      }
      setMiniDrag(null);
      miniDragRef.current = null;
      const cartridgeNote = data.cartridgeId
        ? ` Also saved as cartridge “${data.cartridgeId}” on the sidecar — tap its card in the dock to mount it.`
        : data.cartridgeFailed
          ? " (The cartridge copy didn't save — is the sidecar running on port 3002?)"
          : "";
      setNotice({
        kind: "ok",
        text:
          (vars.list === "library"
            ? vars.id != null
              ? `Updated “${vars.name}” in the tool library — same window, no new copy. Swipe up on the orb for the tool and find it in the library any time.`
              : `Saved “${vars.name}” in the tool library. Swipe up on the orb for the tool and find it in the library any time.`
            : vars.id != null
              ? `Updated “${vars.name}” in the orb dock — same window, no new copy. Tap the orb to scroll your saved windows and bring it back any time.`
              : `Saved “${vars.name}” in the orb dock. Tap the orb to scroll your saved windows and bring it back any time.`) +
          cartridgeNote,
      });
      if (voiceOnRef.current) {
        speakVoice(
          vars.list === "library"
            ? vars.id != null
              ? `Updated ${vars.name} in the tool library.`
              : `Saved ${vars.name} in the tool library.`
            : vars.id != null
              ? `Updated ${vars.name} in the orb dock.`
              : `Saved ${vars.name} in the orb dock.`,
        );
      }
    },
    onError: (e) => {
      dockSaveBusyRef.current = false;
      setNotice({
        kind: "err",
        text:
          e instanceof Error
            ? e.message
            : "Couldn't save that window to the dock.",
      });
    },
  });
  const saveDockMutateRef = useRef(saveDockMutation.mutate);
  saveDockMutateRef.current = saveDockMutation.mutate;

  /** Save the window currently on the canvas into the dock —
   *  into the list it was dropped on: "windows" for the orb,
   *  "library" for the tool. The drag drop passes the dock's
   *  current mode; a chat/voice order passes the list the user
   *  named — the local "save the window" command files it with
   *  the windows, and an agent pass's dockSave files it with
   *  whichever list the ask named ("save this to the dock" →
   *  windows, "save this to the tools" → library). */
  const saveWindowToDock = useCallback(
    (list: "windows" | "library") => {
      const cur = slotsRef.current;
      if (!cur.html && !cur.css && !cur.js) {
        setNotice({
          kind: "err",
          text: "The canvas is empty — there's no window to put away yet. Ask me to build something first.",
        });
        return;
      }
      if (dockSaveBusyRef.current) return;
      dockSaveBusyRef.current = true;
      saveDockMutateRef.current({
        name: dockWindowName(),
        slots: cur,
        // The thumbnail pre-generated when this window was
        // created — saving just stores the copy that has been
        // ready since the window first existed.
        thumb: windowThumbRef.current ?? deriveDockThumb(cur),
        // A window restored from the dock is linked to its row:
        // putting it away updates that row instead of saving a
        // second copy. A window that was never saved has no link
        // and saves as new.
        id: linkedDockRef.current?.id ?? null,
        list,
      });
    },
    [dockWindowName],
  );

  /** Restore a saved window from its JSON onto the canvas. The
   *  one exception: the window that is already open — restoring
   *  it is a no-op that says so. */
  const restoreDockWindow = useCallback(
    (entry: DockWindowEntry) => {
      // Every word this restore says — the notices and the
      // spoken line alike — uses the window's own title with
      // the dock status wrappers peeled off (see
      // cleanWindowName). A window saved before that peeling
      // existed can still carry "Restored “…”" wrappers in its
      // stored name, and reading the raw stored name back is
      // what made a retrieve chant "restored, restored,
      // restored" in the notice and out loud.
      const displayName =
        cleanWindowName(entry.name) || "Canvas window";
      let parsed: OverlaySlots | null = null;
      try {
        const p = JSON.parse(entry.slotsJson) as Partial<OverlaySlots>;
        if (
          typeof p.html === "string" &&
          typeof p.css === "string" &&
          typeof p.js === "string"
        ) {
          parsed = { html: p.html, css: p.css, js: p.js };
        }
      } catch {
        parsed = null;
      }
      if (!parsed) {
        setNotice({
          kind: "err",
          text: `“${displayName}” couldn't be read back from the dock — its saved data is damaged.`,
        });
        return;
      }
      // Tabs first: the window may already be open — on the
      // canvas, or waiting in the strip — and opening it again
      // never makes a second copy. openWindowAsTab links the
      // window to the dock row it came from (from here it IS
      // that saved window — edits update the row by themselves,
      // and putting it away updates the row too), and the row
      // already holds exactly these slots, so it starts out in
      // sync.
      const viaTabs = tabsApiRef.current?.openWindow({
        name: displayName,
        slots: parsed,
        dockWindowId: entry.id,
        libraryId: null,
        summary: `Restored “${displayName}” from the orb dock.`,
      });
      if (viaTabs === "full") {
        // The strip is full — the tab section already said so.
        return;
      }
      if (viaTabs === "active") {
        // The window on the canvas IS this saved window, slot
        // for slot — the one exception, it never needed saving.
        closeDock();
        setNotice({
          kind: "ok",
          text: `“${displayName}” is already open on the canvas — that's the one exception, it never needed saving.`,
        });
        return;
      }
      if (viaTabs === "switched") {
        closeDock();
        setNotice({
          kind: "ok",
          text: `“${displayName}” was already open in a tab — switched to it.`,
        });
        if (voiceOnRef.current) {
          speakVoice(`${displayName} is back on the canvas.`);
        }
        return;
      }
      if (viaTabs !== "opened") {
        // The tab strip's handle isn't filled in yet — the
        // plain single-window restore.
        setSlots(parsed);
        restoredNameRef.current = {
          name: displayName,
          slots: parsed,
        };
        setDockLink({ id: entry.id, name: displayName });
        dockSyncedRef.current = parsed;
        persistSlots(
          parsed,
          `Restored “${displayName}” from the orb dock.`,
        );
      }
      closeDock();
      setNotice({
        kind: "ok",
        text: `“${displayName}” is back on the canvas.`,
      });
      if (voiceOnRef.current) {
        speakVoice(`${displayName} is back on the canvas.`);
      }
    },
    [persistSlots, closeDock, setDockLink],
  );

  const deleteDockMutation = useMutation({
    mutationFn: async (id: number) => api.deleteDockWindow({ id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "Couldn't delete that saved window. Try again.",
      });
    },
  });

  /** Persist a thumbnail change the agent made in a pass: the
   *  pass named the saved window and its complete new thumbnail
   *  (glyph, color, animation) — this writes it to the dock
   *  row, and the saved-window card wears it from then on. */
  const updateThumbMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      glyph: string;
      color: string;
      anim: string;
    }) => {
      const anim = (
        [...DOCK_ANIMS, "none"].includes(vars.anim as DockAnim)
          ? vars.anim
          : "pulse"
      ) as DockAnim | "none";
      return api.updateDockWindowThumb({
        id: vars.id,
        thumbGlyph: vars.glyph,
        thumbColor: vars.color,
        thumbAnim: anim,
      });
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
      const entry = dockWindowsRef.current.find((w) => w.id === vars.id);
      setNotice({
        kind: "ok",
        text: entry
          ? `New thumbnail on “${cleanWindowName(entry.name)}” — it's wearing ${vars.glyph} now.`
          : "Thumbnail changed.",
      });
    },
    onError: (e) => {
      setNotice({
        kind: "err",
        text:
          e instanceof Error
            ? e.message
            : "Couldn't change that thumbnail. Try again.",
      });
    },
  });
  const updateThumbRef = useRef(updateThumbMutation.mutate);
  updateThumbRef.current = updateThumbMutation.mutate;

  /** The automatic dock sync: write a linked window's current
   *  slots back to its dock row — silently, in the background, when
   *  it lands. No notice on a clean success. Failures are NEVER
   *  silent and NEVER drop a live link on a transient error:
   *  - A transient/network failure (server restarting, offline
   *    blip, payload rejection) keeps the link, rolls back the
   *    known-synced snapshot so dirty edits stay marked dirty,
   *    says so in an error notice, and retries twice (after 3s
   *    and 10s); further edits also retry. After those retries
   *    give up, the notice says plainly that the dock copy is
   *    behind until the user edits again or puts it away.
   *  - Only when the server says the row itself is gone ("isn't
   *    in the dock anymore") does the link unlink — with an
   *    explicit notice telling the user the window is now
   *    unsaved and how to re-save it. */
  const dockSyncRetryTimerRef = useRef<number | null>(null);
  const dockSyncFailCountRef = useRef(0);
  const dockSyncWarnedRef = useRef(false);
  const [dockSyncRetryTick, setDockSyncRetryTick] = useState(0);
  const clearDockSyncRetryTimer = useCallback(() => {
    if (dockSyncRetryTimerRef.current !== null) {
      window.clearTimeout(dockSyncRetryTimerRef.current);
      dockSyncRetryTimerRef.current = null;
    }
  }, []);
  useEffect(() => () => clearDockSyncRetryTimer(), [clearDockSyncRetryTimer]);
  const linkedRowId = linkedDock?.id ?? null;
  useEffect(() => {
    clearDockSyncRetryTimer();
    dockSyncFailCountRef.current = 0;
    dockSyncWarnedRef.current = false;
  }, [linkedRowId, clearDockSyncRetryTimer]);

  const syncDockMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      name: string;
      slots: OverlaySlots;
      /** The last known-synced slots before this attempt, for rollback. */
      prevSlots: OverlaySlots | null;
      thumb: DockThumb;
    }) =>
      api.updateDockWindow({
        id: vars.id,
        name: vars.name,
        slotsJson: JSON.stringify(vars.slots),
        thumbGlyph: vars.thumb.glyph,
        thumbColor: vars.thumb.color,
        thumbAnim: vars.thumb.anim,
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
      if (linkedDockRef.current?.id !== vars.id) return;
      clearDockSyncRetryTimer();
      dockSyncFailCountRef.current = 0;
      if (dockSyncWarnedRef.current) {
        dockSyncWarnedRef.current = false;
        setNotice((cur) =>
          cur?.kind === "err" && cur.text.startsWith("Dock auto-save:")
            ? {
                kind: "ok",
                text: `Dock auto-save caught up — “${cleanWindowName(vars.name)}” is saved in the dock.`,
              }
            : cur,
        );
      }
    },
    onError: (err, vars) => {
      if (linkedDockRef.current?.id !== vars.id) return;
      const msg = err instanceof Error ? err.message : String(err);
      clearDockSyncRetryTimer();
      if (/isn't in the dock anymore/.test(msg)) {
        dockSyncFailCountRef.current = 0;
        dockSyncWarnedRef.current = false;
        setDockLink(null);
        dockSyncedRef.current = null;
        setNotice({
          kind: "err",
          text: `Dock auto-save: “${cleanWindowName(vars.name)}” is no longer in the dock — the window on your screen is now unsaved. Put it away to save it again.`,
        });
        return;
      }
      // Don't clobber a newer in-flight snapshot with an older rollback.
      if (dockSyncedRef.current === vars.slots) {
        dockSyncedRef.current = vars.prevSlots;
      }
      const fails = ++dockSyncFailCountRef.current;
      if (fails <= 2) {
        dockSyncRetryTimerRef.current = window.setTimeout(
          () => {
            dockSyncRetryTimerRef.current = null;
            setDockSyncRetryTick((n) => n + 1);
          },
          fails === 1 ? 3000 : 10000,
        );
      }
      if (!dockSyncWarnedRef.current || fails === 3) {
        dockSyncWarnedRef.current = true;
        setNotice({
          kind: "err",
          text:
            fails <= 2
              ? `Dock auto-save: couldn't save edits to “${cleanWindowName(vars.name)}” right now — retrying. Your window on screen is unchanged.`
              : `Dock auto-save: still failing for “${cleanWindowName(vars.name)}” — edits are on screen but not saved in the dock. Edit again or put the window away to retry.`,
        });
      }
    },
  });
  const syncDockMutateRef = useRef(syncDockMutation.mutate);
  syncDockMutateRef.current = syncDockMutation.mutate;

  // While the canvas window is linked to a dock row, the dock
  // file updates BY ITSELF: any change to the slots — an agent
  // pass editing the window, the user's own edits in the code
  // panel — is written back to the row, debounced like the
  // canvas-memory persist so typing doesn't save per keystroke.
  // The user never has to put the window back into the dock for
  // an edit to land; putting it away is only how a brand-new
  // window is saved the first time. The row keeps the window's
  // own title (the link's name) — an edit never renames the
  // window — while its thumbnail is the current pre-generated
  // one, so the card always shows the window as it stands. The
  // link ends when the canvas empties (or on a confirmed row
  // deletion above): the window was put away, erased, or
  // cleared, and whatever is built next is a new window.
  // dockSyncRetryTick re-enters the effect on a scheduled retry.
  useEffect(() => {
    const link = linkedDockRef.current;
    if (!link) return;
    if (!slots.html && !slots.css && !slots.js) {
      setDockLink(null);
      dockSyncedRef.current = null;
      return;
    }
    const synced = dockSyncedRef.current;
    if (
      synced &&
      synced.html === slots.html &&
      synced.css === slots.css &&
      synced.js === slots.js
    ) {
      return;
    }
    const t = window.setTimeout(() => {
      const curLink = linkedDockRef.current;
      const cur = slotsRef.current;
      if (!curLink || curLink.id !== link.id) return;
      if (!cur.html && !cur.css && !cur.js) return;
      const last = dockSyncedRef.current;
      if (
        last &&
        last.html === cur.html &&
        last.css === cur.css &&
        last.js === cur.js
      ) {
        return;
      }
      dockSyncedRef.current = cur;
      syncDockMutateRef.current({
        id: curLink.id,
        name: curLink.name,
        slots: cur,
        prevSlots: last,
        thumb: windowThumbRef.current ?? deriveDockThumb(cur),
      });
    }, 1200);
    return () => window.clearTimeout(t);
  }, [slots, setDockLink, dockSyncRetryTick]);

  /** Carry out a pass's dock answers: a thumbnail change for a
   *  saved window the user asked for, opening a saved window
   *  the user asked for by its thumbnail title — the restore
   *  reuses the exact tap path, saved JSON and all — and/or
   *  saving the CURRENT canvas window into the dock list the
   *  user named ("save this to the dock" → the saved-windows
   *  list; "save this to the tools" / "save this to the tool
   *  library" → the library), which goes through the exact
   *  same save as the manual drag into the orb or the tool. */
  const applyDockResult = useCallback(
    (data: {
      dockThumb: {
        id: number;
        glyph: string;
        color: string;
        anim: string;
      } | null;
      dockOpenId: number | null;
      dockSave: { list: "windows" | "library" } | null;
    }) => {
      if (data.dockThumb) {
        updateThumbRef.current(data.dockThumb);
      }
      if (data.dockOpenId != null) {
        const entry = dockWindowsRef.current.find(
          (w) => w.id === data.dockOpenId,
        );
        if (entry) restoreDockWindow(entry);
      }
      if (data.dockSave) {
        saveWindowToDock(data.dockSave.list);
      }
    },
    [restoreDockWindow, saveWindowToDock],
  );

  return {
    dockOpen,
    dockActive,
    setDockActive,
    dockIconsHidden,
    setDockIconsHidden,
    dockMode,
    setDockMode,
    dockChipHidden,
    miniDrag,
    setMiniDrag,
    miniDragRef,
    orbRef,
    dockWindowsQuery,
    allDockEntries,
    dockWindows,
    libraryWindows,
    dockWindowsRef,
    dockHasWindow,
    windowThumb,
    windowThumbRef,
    restoredNameRef,
    linkedDockRef,
    linkedDock,
    dockSyncedRef,
    setDockLink,
    dockRelinkRef,
    windowIsIcon,
    setWindowIsIcon,
    windowDragging,
    setWindowDraggingRef,
    openDock,
    closeDock,
    toggleDockChip,
    openLibrary,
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
    linkedEntry,
    linkedHere,
    dockWindowName,
    saveWindowToDock,
    restoreDockWindow,
    pinnedCartridges,
    mountCartridge,
    unpinCartridge,
    deleteDockMutation,
    applyDockResult,
  };
}
