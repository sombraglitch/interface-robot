// useReaction — the reaction foundation as one hook.
// Extracted verbatim from App() (2026-12-14 cleanup, fifth
// hooks slice, after useDock, useChat, useCamera's feed
// lifecycle, and useTrackers): the React on/off setting
// (persisted on the device), the NoticeWatcher wiring, the
// noticed-thing handler the tracker loop feeds, the naming
// pass (reactToNoticed) that replaces the instant local line
// with the agent's own, the pending-notice bookkeeping while
// the avatar is occupied, the scene reset on a new feed, and
// the reaction's self-ending timer — moved without behavior
// change. The watcher's own cooldowns and scene learning
// stay in notice.ts, untouched.
//
// App() calls the hook right after useCamera and before
// useTrackers: the tracker loop's noticing branch consumes
// this hook's seam (reactOn + noticeWatcherRef +
// noticedHandlerRef) exactly as it consumed the inline
// declarations, and the engine consumes useCamera's feed
// refs (source / facing / feed-hidden) the same way. The
// state declarations used to sit near the top of App() and
// the engine beside the crop helper; they register here now.
// Nothing above the hook call read them eagerly — the menu
// toggle, the "react on/off" commands, and the perch robot
// all sit below and resolve the destructured names under
// their original identifiers. Two seams moved with the call
// site, both documented where they land in App.tsx: the crop
// helper moved up beside the hook (the naming pass crops the
// noticed thing; the helper only ever needed the feed refs
// and sizes, all live by then), and the reaction's two
// effects register before the tracker loops' instead of
// after — on a source change the watcher now resets before
// the loop's first tick rather than after it, which the
// watcher's baseline window absorbs (the first ticks after a
// reset are inventory, never news, either way).
//
// What the reaction needs from the rest of App() arrives as
// deps: the crop helper, the feed state and refs from
// useCamera, the voice and placement busy refs the naming
// pass reads, and the look action's forward handle plus its
// pacing ref and in-flight flag — a noticed thing with the
// feed hidden stirs a curious look through that handle; the
// look action itself has since moved to useLook (called
// right before this hook in App()), while the analyze /
// draw / place passes have since moved to usePasses
// (the section engine to useSections). The busy
// gate's assignment also stays in App(), beside the
// thinking label it reads (computed from the passes'
// in-flight state far below the hook call); it writes
// reactionBusyRef and flushes through flushPendingNoticeRef,
// both returned here, at the exact spot it always ran.
import {
type RefObject,
useCallback,
useEffect,
useRef,
useState,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "./api";
import {
localReactionLine,
type NoticedThing,
NoticeWatcher,
} from "./notice";
import type { Box } from "./tracker";
import {
type Crop,
type Facing,
type LookRequest,
type SourceKind,
} from "./app-shared";
import {
loadReactSetting,
saveReactSetting,
} from "./settings";
import { speakVoice } from "./voice";
import type { AvatarReaction } from "./intro-idle";

/** Everything useReaction reads or writes outside itself. */
export interface UseReactionDeps {
  /** Crop a processing-frame box out of the feed — the
   *  naming pass reads the noticed thing from this crop.
   *  The helper itself stays in App() (the zoom view and the
   *  ask paths crop through it too), moved up beside the
   *  hook call. */
  cropRegion: (box: Box, target?: number) => Crop | null;
  /** The feed, from useCamera: the scene reset keys on
   *  source / facing, the curious-look branch and the naming
   *  pass read the refs, and the reaction's turn toward the
   *  thing is mirror-corrected for the selfie preview. */
  source: SourceKind;
  facing: Facing;
  mirrored: boolean;
  sourceRef: RefObject<SourceKind>;
  facingRef: RefObject<Facing>;
  feedHiddenRef: RefObject<boolean>;
  /** Spoken naming lines follow the voice toggle; a curious
   *  look never starts over a placement pass in flight. */
  voiceOnRef: RefObject<boolean>;
  placeBusyRef: RefObject<boolean>;
  /** The look action's seam, from useLook: whether a look
   *  is out (the bubble holds while it is), the forward
   *  handle a curious look fires through, and the pacing
   *  ref autonomous looks share. */
  looking: boolean;
  performLookRef: RefObject<((req: LookRequest) => void) | null>;
  lastAutonomousLookRef: RefObject<number>;
}

export function useReaction(deps: UseReactionDeps) {
  const {
    cropRegion,
    source,
    facing,
    mirrored,
    sourceRef,
    facingRef,
    feedHiddenRef,
    voiceOnRef,
    placeBusyRef,
    looking,
    performLookRef,
    lastAutonomousLookRef,
  } = deps;

  // ---- React to the camera (the reaction foundation) ----
  // On by default, persisted on the device (see
  // loadReactSetting): while the camera (or a picked video,
  // the simulated feed) runs, the NoticeWatcher reads the
  // merged detections and anything genuinely new — entering,
  // or held up close — prompts the avatar to react: turn
  // toward it, bubble line, name it. The reaction the perch
  // robot is currently wearing lives here; the watcher and
  // the busy/pending bookkeeping ride refs because the
  // processing loop and the naming pass reach them from
  // callbacks. Noticing draws no rectangles and starts no
  // Live AI — the tracking gate is untouched either way.
  const [reactOn, setReactOnState] = useState<boolean>(loadReactSetting);
  const reactOnRef = useRef(reactOn);
  reactOnRef.current = reactOn;
  const [reaction, setReaction] = useState<AvatarReaction | null>(null);
  const reactionRef = useRef<AvatarReaction | null>(null);
  reactionRef.current = reaction;
  const noticeWatcherRef = useRef<NoticeWatcher>(new NoticeWatcher());
  // True while the avatar is otherwise occupied (intro still
  // booting, a takeover or in-place performance up, an ask in
  // flight): a noticed thing waits as pending instead of
  // barging in, and drops if the moment passes. Updated each
  // render beside thinkingLabel, where all its inputs live.
  const reactionBusyRef = useRef(true);
  const pendingNoticeRef = useRef<{
    thing: NoticedThing;
    at: number;
  } | null>(null);
  // The processing loop's door into the reaction engine,
  // assigned beside the naming pass below (it needs the crop
  // helper, which lives further down) — the same forward-ref
  // pattern as applyTrackingOrder.
  const noticedHandlerRef = useRef<(thing: NoticedThing) => void>(() => {});
  const flushPendingNoticeRef = useRef<() => void>(() => {});

  const setReactOn = useCallback((on: boolean) => {
    reactOnRef.current = on;
    setReactOnState(on);
    saveReactSetting(on);
    if (!on) {
      // Off means off now: no reaction up, nothing pending,
      // and the scene forgotten — turning it back on starts
      // from a fresh baseline, not a backlog.
      setReaction(null);
      pendingNoticeRef.current = null;
      noticeWatcherRef.current.reset();
    }
  }, []);

  // ---- The reaction engine: noticed → react → name ----
  // The watcher (notice.ts) decides WHAT is new; this is what
  // happens next. The reaction is instant and local first —
  // the robot turns toward the thing wearing the curious face
  // and the bubble names what the detector named (or honestly
  // asks about what it didn't) — and the agent is prompted at
  // the same moment: reactToNoticed reads a crop of the thing
  // and its line replaces the local one, naming the thing for
  // real (a hex nut, not just "what's that?"), spoken when
  // voice is on. The local line is never spoken over the
  // naming pass; if the pass fails, the local line is spoken
  // instead and stands as the honest reaction. A thing
  // noticed while the avatar is occupied (takeover,
  // performance, an ask in flight, intro still booting) waits
  // as pending for a few seconds rather than barging in.
  const reactMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      imageBase64: string;
      detectorLabel: string | null;
      reason: NoticedThing["reason"];
    }) =>
      api.reactToNoticed({
        imageBase64: vars.imageBase64,
        mimeType: "image/jpeg",
        detectorLabel: vars.detectorLabel,
        reason: vars.reason,
        ...(sourceRef.current === "camera"
          ? { facing: facingRef.current }
          : {}),
      }),
    onSuccess: (data, vars) => {
      const cur = reactionRef.current;
      if (!cur || cur.id !== vars.id) return;
      // The moment passed while the pass was out (a takeover
      // or an ask took the stage): drop the update rather
      // than speak over the reply.
      if (reactionBusyRef.current) {
        setReaction(null);
        return;
      }
      setReaction({
        ...cur,
        line: data.line,
        face: data.face,
        name: data.name,
        phase: "named",
        naming: false,
      });
      if (voiceOnRef.current) speakVoice(data.line);
    },
    onError: (_err, vars) => {
      const cur = reactionRef.current;
      if (!cur || cur.id !== vars.id) return;
      // Naming failed: the instant local line stands, and is
      // spoken now so the reaction still lands out loud. No
      // error notice — the bubble already said what is known.
      setReaction({ ...cur, naming: false });
      if (voiceOnRef.current && !reactionBusyRef.current) {
        speakVoice(cur.line);
      }
    },
  });
  const reactMutateRef = useRef(reactMutation.mutate);
  reactMutateRef.current = reactMutation.mutate;

  /** Show a noticed thing as the robot's reaction and prompt
   *  the agent to name it. When the feed is HIDDEN the robot is
   *  the eyes — the user cannot see what it noticed — so
   *  curiosity goes further: it takes a LOOK (still snapped and
   *  saved, feed never shown) and reacts however it decides,
   *  window and all. That look replaces the naming pass; the
   *  instant local bubble still shows first, turning toward
   *  the thing. With the feed showing, the user sees the thing
   *  themselves and the bubble reaction is the whole of it. */
  const showReaction = useCallback(
    (thing: NoticedThing) => {
      const crop = cropRegion(thing.box, 480);
      const line = localReactionLine(
        thing,
        noticeWatcherRef.current.reactionCount,
      );
      const curiousLook =
        sourceRef.current === "camera" &&
        feedHiddenRef.current &&
        !placeBusyRef.current &&
        Date.now() - lastAutonomousLookRef.current >= 30_000;
      setReaction({
        id: thing.id,
        line,
        face: "curious",
        name: thing.label ? thing.label.replace(/_/g, " ") : null,
        // Mirror-correct for the selfie preview so the robot
        // turns toward the thing as the user sees it.
        center: {
          x: mirrored ? 1 - thing.center.x : thing.center.x,
          y: thing.center.y,
        },
        phase: "noticed",
        naming: !curiousLook && crop != null,
      });
      if (curiousLook) {
        performLookRef.current?.({
          reason: "curious",
          instruction: thing.label
            ? `You got curious: a ${thing.label.replace(/_/g, " ")} ${thing.reason === "held-up" ? "was held up close to you" : "just entered your view"}. Take your look and react however you decide.`
            : `You got curious: something you can't name yet ${thing.reason === "held-up" ? "was held up close to you" : "just entered your view"}. Take your look and react however you decide.`,
          triggerLabel: thing.label,
          triggerReason: thing.reason,
        });
      } else if (crop) {
        reactMutateRef.current({
          id: thing.id,
          imageBase64: crop.base64,
          detectorLabel: thing.label,
          reason: thing.reason,
        });
      } else if (voiceOnRef.current) {
        // No crop to name from: the local line is the whole
        // reaction, spoken as it shows.
        speakVoice(line);
      }
    },
    [cropRegion, mirrored],
  );

  // The processing loop's door (see noticedHandlerRef): a
  // thing was noticed. React now, or hold it as pending
  // while the avatar is occupied.
  noticedHandlerRef.current = (thing) => {
    if (!reactOnRef.current) return;
    if (reactionBusyRef.current || reactionRef.current) {
      pendingNoticeRef.current = { thing, at: performance.now() };
      return;
    }
    showReaction(thing);
  };
  // When the avatar frees up, a still-fresh pending notice
  // gets its reaction; a stale one is dropped — reacting to
  // something that left a while ago is not noticing.
  flushPendingNoticeRef.current = () => {
    const pending = pendingNoticeRef.current;
    if (!pending) return;
    if (reactionBusyRef.current || reactionRef.current) return;
    pendingNoticeRef.current = null;
    if (!reactOnRef.current) return;
    if (performance.now() - pending.at > 8000) return;
    showReaction(pending.thing);
  };

  // A new feed is a new scene: the watcher forgets the old
  // one and re-baselines, and any reaction to the old scene
  // ends. A lens flip is a new scene too.
  useEffect(() => {
    noticeWatcherRef.current.reset();
    pendingNoticeRef.current = null;
    setReaction(null);
  }, [source, facing]);

  // The reaction ends itself: the named line gets its beat,
  // the local line holds while naming is out (capped), and
  // then the robot settles back to idle.
  useEffect(() => {
    if (!reaction) return;
    // While a curiosity look is out, the bubble holds — the
    // robot is still looking at the thing it turned toward.
    const ms = looking
      ? 30000
      : reaction.phase === "named"
        ? 6500
        : reaction.naming
          ? 12000
          : 5500;
    const id = reaction.id;
    const t = window.setTimeout(() => {
      if (reactionRef.current?.id === id) setReaction(null);
    }, ms);
    return () => window.clearTimeout(t);
  }, [reaction, looking]);

  return {
    reactOn,
    reactOnRef,
    setReactOn,
    reaction,
    setReaction,
    noticeWatcherRef,
    noticedHandlerRef,
    reactionBusyRef,
    flushPendingNoticeRef,
  };
}
