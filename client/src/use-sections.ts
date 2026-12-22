// useSections — section analysis as one hook. Extracted
// verbatim from App() (2026-12-14 cleanup, sixth hooks
// slice, after useDock, useChat, useCamera's feed
// lifecycle, useTrackers, and useReaction): the sections
// on/off mode and length setting (persisted on the
// device), the capture / readout status the stage strip
// shows, the analyzeSection pass a finished section goes
// to (its last frame named outright, so the reading
// anchors to the section's end), the on-device sound
// meter (per-second loudness and pitch-band split —
// measurements only, never heard, never transcribed),
// and the capture engine itself — stills sampled across
// each section, a final still at its very end, repeat
// while engaged — moved without behavior change.
//
// App() calls the hook at the exact spot the audio meter
// and engine sat, right after the live loop's effect, so
// the engine effect registers in the same order it always
// did (the frame loop stands down in sections mode; the
// engine drives the passes). The state declarations used
// to sit near the top of App() beside the live state and
// the section pass between the analyze and draw passes;
// they register here now. Nothing between those spots and
// the hook call read them eagerly — the one reader above
// the call, the live loop effect's sections stand-down,
// reads analysisModeRef from its closure when it runs,
// by which time the destructure has resolved it (the same
// forward-closure pattern resetScene uses for the tracker
// names). Everything below — the camera chip's sections
// toggle, the Settings length timer, the section
// commands, the status line — resolves the destructured
// names under their original identifiers. The analyze /
// draw / place passes have since moved to usePasses
// (the look action to useLook);
// a finished section's result lands through
// applyLivePassResult, passed as a dep, exactly as a
// frame pass's does.
//
// What the sections need from the rest of App() arrives
// as deps: the watching conditions the engine engages
// under (live mode, a running moving feed, the tracking
// gate), the feed refs the meter and pass read, the
// frame capture and track snapshot the engine samples
// with, the payload builders the pass sends, and the
// live loop's busy / failure bookkeeping the pass shares
// with the frame loop.
import {
type Dispatch,
type RefObject,
type SetStateAction,
useCallback,
useEffect,
useRef,
useState,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import {
type Facing,
type SourceKind,
type TrackerId,
} from "./app-shared";
import {
type AnalysisMode,
clampSectionSecs,
loadSectionSettings,
saveSectionSettings,
SECTION_MAX_SECS,
type SectionAudioMeter,
type SectionAudioSummary,
type SectionPayload,
} from "./settings";
import { voiceBus } from "./voice";

/** Everything useSections reads or writes outside itself. */
export interface UseSectionsDeps {
  /** The watching conditions the engine engages under,
   *  beside the sections mode itself: Live AI armed, a
   *  running feed, and the tracking gate open. The source
   *  kind decides moving feed vs photo. */
  liveMode: boolean;
  running: boolean;
  trackingOn: boolean;
  source: SourceKind;
  /** The feed, from useCamera: the pass names the facing
   *  for a live camera, the meter opens its microphone
   *  only for one, and a picked video's own sound comes
   *  through the video element. */
  sourceRef: RefObject<SourceKind>;
  facingRef: RefObject<Facing>;
  videoRef: RefObject<HTMLVideoElement | null>;
  /** The engine's sampling tools: stills off the live
   *  feed, and the track snapshot taken in the last
   *  frame's moment. */
  captureFrame: () => string | null;
  buildTracksPayload: () => SectionPayload["tracksAtEnd"];
  /** The pass's payload builders, shared with the frame
   *  pass: the targeting config and the camera state ride
   *  every live reading. */
  buildTargetingPayload: () => NonNullable<
    ApiResponse<typeof api, "analyzeFrame">["targeting"]
  >;
  buildCameraState: () => {
    feed: SourceKind;
    feedHidden: boolean;
    torchOn: boolean;
    torchSupported: boolean;
  };
  /** Land a finished section's reading exactly as a frame
   *  pass's lands — same response shape on purpose. The
   *  landing itself stays in App() with the live state it
   *  writes. */
  applyLivePassResult: (
    data: ApiResponse<typeof api, "analyzeFrame">,
  ) => void;
  /** The gate and active tracker as they stand, sent with
   *  the pass so it knows whether the agent is watching
   *  and with what. */
  trackingOnRef: RefObject<boolean>;
  activeTrackerRef: RefObject<TrackerId>;
  /** The live loop's shared bookkeeping: a section pass
   *  in flight holds the busy flag (the frame loop and
   *  the next section both stand down rather than stack),
   *  and two failures in a row stop Live AI with the
   *  error line. */
  liveBusyRef: RefObject<boolean>;
  liveFailRef: RefObject<number>;
  setLiveMode: Dispatch<SetStateAction<boolean>>;
  setLiveError: Dispatch<SetStateAction<string | null>>;
}

export function useSections(deps: UseSectionsDeps) {
  const {
    liveMode,
    running,
    trackingOn,
    source,
    sourceRef,
    facingRef,
    videoRef,
    captureFrame,
    buildTracksPayload,
    buildTargetingPayload,
    buildCameraState,
    applyLivePassResult,
    trackingOnRef,
    activeTrackerRef,
    liveBusyRef,
    liveFailRef,
    setLiveMode,
    setLiveError,
  } = deps;

  // ---- Section analysis ----
  // The loop's second reading mode (the user's build, 2026-12-10):
  // instead of one frame per pass, the feed is captured in
  // SECTIONS — stretches of recorded media — and each finished
  // section goes to the analyzeSection pass: stills sampled
  // across it plus the sound the device measured while it ran,
  // and the agent reads what HAPPENED across the stretch. The
  // toggle lives in the camera chip's drop-down menu and the
  // length timer in the app menu beside the chat box; both
  // settings persist on the device (see
  // the module-level section settings). Sections need a moving
  // feed — the camera or a picked video; a photo keeps being
  // read frame by frame. The engine itself is below in this
  // hook, beside the audio meter.
  const [analysisMode, setAnalysisModeState] =
    useState<AnalysisMode>(() => loadSectionSettings().mode);
  const [sectionSecs, setSectionSecsState] = useState<number>(
    () => loadSectionSettings().secs,
  );
  const analysisModeRef = useRef(analysisMode);
  analysisModeRef.current = analysisMode;
  const sectionSecsRef = useRef(sectionSecs);
  sectionSecsRef.current = sectionSecs;
  const setAnalysisMode = useCallback((mode: AnalysisMode) => {
    analysisModeRef.current = mode;
    setAnalysisModeState(mode);
    saveSectionSettings(mode, sectionSecsRef.current);
  }, []);
  const setSectionSecs = useCallback((secs: number) => {
    const clamped = clampSectionSecs(secs);
    sectionSecsRef.current = clamped;
    setSectionSecsState(clamped);
    saveSectionSettings(analysisModeRef.current, clamped);
  }, []);
  // The section being captured right now (its number and how
  // far in it is) and the latest finished section's readout —
  // both feed the small status line under the narration strip.
  const [sectionCapture, setSectionCapture] = useState<{
    index: number;
    elapsed: number;
  } | null>(null);
  const [sectionReadout, setSectionReadout] = useState<{
    index: number;
    audioLine: string | null;
    // The second the finished section's last frame was taken
    // at — shown in the readout line so the section's end
    // point (the frame an overlay would anchor to) is visible.
    lastFrameAtSec: number | null;
  } | null>(null);
  const sectionIndexRef = useRef(0);

  // ---- Section passes: one recorded section of the feed ----
  // The section engine (below in this hook) captures
  // each section — stills sampled across it while it runs, a
  // final still at its very end (its last frame), plus its
  // measured sound — and hands the finished section here, with
  // the last frame named and the end-of-section tracks riding
  // along in the payload. The pass returns the same shape as a
  // frame pass, so the result lands through
  // applyLivePassResult identically; the only extra is the
  // section readout line (its number, its last frame's second,
  // and its one-line sound summary) under the narration strip.
  const sectionMutation = useMutation({
    mutationFn: async (payload: SectionPayload) =>
      api.analyzeSection({
        frames: payload.frames.map((f) => ({
          dataBase64: f.dataBase64,
          mimeType: "image/jpeg",
          atSec: Math.min(SECTION_MAX_SECS, f.atSec),
        })),
        sectionSecs: payload.secs,
        // The section's last frame, named outright: which of
        // the stills it is and the second it was taken at. The
        // tracks below were snapshotted in the same moment, so
        // their positions are positions in that last frame —
        // the frame an overlay built from this reading lands
        // on.
        lastFrame: payload.lastFrame,
        // The rectangles as they stood in the last frame
        // (snapshotted by the engine at the section's end, not
        // re-read here — by the time this runs the feed has
        // moved on into the next section) — the labels and
        // locks bind to these.
        tracks: payload.tracksAtEnd,
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        cameraState: buildCameraState(),
        ...(payload.audio ? { audio: payload.audio } : {}),
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
      }),
    onSuccess: (data, payload) => {
      applyLivePassResult(data);
      setSectionReadout({
        index: payload.index,
        audioLine: payload.audioLine,
        lastFrameAtSec: payload.lastFrame.atSec,
      });
    },
    onError: () => {
      liveFailRef.current += 1;
      if (liveFailRef.current >= 2) {
        setLiveMode(false);
        setLiveError(
          "Section analysis stopped — it couldn't read the feed twice in a row. Tap Live AI to try again.",
        );
      }
    },
    onSettled: () => {
      liveBusyRef.current = false;
    },
  });
  const sectionMutateRef = useRef(sectionMutation.mutate);
  sectionMutateRef.current = sectionMutation.mutate;

  // ---- Section audio: measured on the device, never heard ----
  // While a section is captured, a meter reads its sound: for
  // the camera, a microphone-only stream opened just for this
  // (the camera stream itself is video-only; the mic stream is
  // analysis-only — never played back, never recorded to
  // storage, stopped the moment sections disengage); for a
  // picked video, the video element's own sound via
  // captureStream. An AnalyserNode turns the sound into
  // numbers: per-second loudness (RMS) and the low / mid / high
  // pitch-band split. That is ALL the agent ever gets about the
  // sound — measurements, not listening: there is no
  // transcription anywhere in this app, and the section pass
  // is instructed to say only when sound happened and how loud
  // it was. Any failure along the way (no mic permission, no
  // captureStream, a suspended audio context) leaves the meter
  // null and the section is read from its stills alone, with
  // the readout saying no sound was measured.
  const setupSectionAudio =
    async (): Promise<SectionAudioMeter | null> => {
      try {
        const AC =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AC) return null;
        const actx = new AC();
        let node: AudioNode | null = null;
        let micStream: MediaStream | null = null;
        if (sourceRef.current === "camera") {
          try {
            micStream = await navigator.mediaDevices.getUserMedia({
              audio: true,
            });
            node = actx.createMediaStreamSource(micStream);
          } catch {
            // No microphone for the meter: the section is read
            // from its stills alone.
            node = null;
          }
        } else {
          const v = videoRef.current as
            | (HTMLVideoElement & { captureStream?: () => MediaStream })
            | null;
          if (v?.captureStream) {
            try {
              const s = v.captureStream();
              if (s.getAudioTracks().length > 0) {
                node = actx.createMediaStreamSource(s);
              }
            } catch {
              node = null;
            }
          }
        }
        if (!node) {
          void actx.close().catch(() => undefined);
          return null;
        }
        const analyser = actx.createAnalyser();
        analyser.fftSize = 2048;
        node.connect(analyser);
        await actx.resume().catch(() => undefined);
        if (actx.state !== "running") {
          // A context that never started reads as digital
          // silence — reporting that as "a quiet section" would
          // be inventing a measurement. No meter instead.
          micStream?.getTracks().forEach((t) => t.stop());
          void actx.close().catch(() => undefined);
          return null;
        }
        const meter: SectionAudioMeter = {
          ctx: actx,
          analyser,
          micStream,
          perSecondSum: new Array<number>(SECTION_MAX_SECS).fill(0),
          perSecondCount: new Array<number>(SECTION_MAX_SECS).fill(0),
          bandSum: [0, 0, 0],
        };
        // The section's sound is a listener too: hold the shared
        // listening lease while the mic is open (camera only — a picked
        // video's sound comes from the video element, not the mic). If
        // another surface claims the mic, this stream stops and the
        // section reports "no sound measured" instead of false silence.
        if (micStream) {
          meter.lease = voiceBus.claim("listening", () => {
            meter.lost = true;
            micStream?.getTracks().forEach((t) => t.stop());
          });
        }
        return meter;
      } catch {
        return null;
      }
    };

  const teardownSectionAudio = (meter: SectionAudioMeter | null): void => {
    if (!meter) return;
    meter.lease?.();
    try {
      meter.analyser.disconnect();
    } catch {
      // Already disconnected — teardown continues regardless.
    }
    meter.micStream?.getTracks().forEach((t) => t.stop());
    void meter.ctx.close().catch(() => undefined);
  };

  const resetSectionAudio = (meter: SectionAudioMeter): void => {
    meter.perSecondSum.fill(0);
    meter.perSecondCount.fill(0);
    meter.bandSum[0] = 0;
    meter.bandSum[1] = 0;
    meter.bandSum[2] = 0;
  };

  const sampleSectionAudio = (
    meter: SectionAudioMeter,
    elapsed: number,
  ): void => {
    const td = new Float32Array(meter.analyser.fftSize);
    meter.analyser.getFloatTimeDomainData(td);
    let squares = 0;
    for (const v of td) squares += v * v;
    const rms = Math.sqrt(squares / td.length);
    const sec = Math.min(
      meter.perSecondSum.length - 1,
      Math.max(0, Math.floor(elapsed)),
    );
    meter.perSecondSum[sec] = (meter.perSecondSum[sec] ?? 0) + rms;
    meter.perSecondCount[sec] = (meter.perSecondCount[sec] ?? 0) + 1;
    const fd = new Float32Array(meter.analyser.frequencyBinCount);
    meter.analyser.getFloatFrequencyData(fd);
    const nyquist = meter.ctx.sampleRate / 2;
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 1; i < fd.length; i++) {
      const db = fd[i] ?? -100;
      if (!Number.isFinite(db)) continue;
      const hz = (i / fd.length) * nyquist;
      const energy = Math.pow(10, db / 10);
      if (hz < 250) low += energy;
      else if (hz < 4000) mid += energy;
      else high += energy;
    }
    meter.bandSum[0] += low;
    meter.bandSum[1] += mid;
    meter.bandSum[2] += high;
  };

  // A section's sound counts as measured only if the meter
  // actually sampled EVERY second of it: the meter starts
  // asynchronously (a microphone permission prompt can take a
  // moment), and an unmeasured second must never be reported
  // as a silent one.
  const sectionAudioComplete = (
    meter: SectionAudioMeter,
    secs: number,
  ): boolean => {
    for (let i = 0; i < secs; i++) {
      if ((meter.perSecondCount[i] ?? 0) === 0) return false;
    }
    return true;
  };

  const finalizeSectionAudio = (
    meter: SectionAudioMeter,
    secs: number,
  ): SectionAudioSummary => {
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const perSecond: number[] = [];
    for (let i = 0; i < secs; i++) {
      const count = meter.perSecondCount[i] ?? 0;
      perSecond.push(
        count > 0 ? round2((meter.perSecondSum[i] ?? 0) / count) : 0,
      );
    }
    const total = meter.bandSum[0] + meter.bandSum[1] + meter.bandSum[2];
    return {
      perSecond,
      lowShare: total > 0 ? round2(meter.bandSum[0] / total) : 0,
      midShare: total > 0 ? round2(meter.bandSum[1] / total) : 0,
      highShare: total > 0 ? round2(meter.bandSum[2] / total) : 0,
    };
  };

  // The one-line sound summary the stage strip shows for a
  // finished section — the same measured facts the agent got,
  // in the user's words, never dressed up as listening.
  const sectionAudioLine = (audio: SectionAudioSummary | null): string => {
    if (!audio || audio.perSecond.length === 0) {
      return "No sound was measured for this section.";
    }
    const peak = Math.max(...audio.perSecond);
    if (peak < 0.02) return "Sound: near silent the whole section.";
    const peakSec = audio.perSecond.indexOf(peak) + 1;
    const word =
      peak < 0.06
        ? "quiet"
        : peak < 0.15
          ? "moderate"
          : peak < 0.3
            ? "loud"
            : "very loud";
    const quietShare =
      audio.perSecond.filter((v) => v < 0.02).length / audio.perSecond.length;
    const mostly = quietShare >= 0.7 ? "mostly quiet · " : "";
    return `Sound: ${mostly}loudest at ~${peakSec}s in (${word}).`;
  };

  // ---- The section engine: capture a section, analyze it, repeat ----
  // Engaged exactly while the watching conditions hold AND the
  // analysis mode is sections AND the feed moves (camera or
  // picked video — a photo has no sections and keeps the frame
  // loop). Each section: stills are sampled at fixed fractions
  // of its length from the live feed (the same captureFrame the
  // frame loop uses), the meter samples the sound, and at the
  // section's end one more still is captured on the spot — the
  // section's LAST FRAME, taken at the section's final second,
  // with the track snapshot taken in the same moment — and the
  // finished section goes to analyzeSection with that last
  // frame named outright, so the agent knows where the section
  // ended and can anchor anything it places to the last frame's
  // layout — unless the previous section's pass is still in
  // flight, in which case this one is dropped rather than
  // stacked (the next section is already recording). Changing
  // the length timer restarts the engine, so a section is never
  // a mix of two lengths.
  const sectionsEngaged =
    analysisMode === "sections" &&
    liveMode &&
    running &&
    trackingOn &&
    (source === "camera" || source === "video");
  useEffect(() => {
    if (!sectionsEngaged) return;
    let cancelled = false;
    const secs = sectionSecsRef.current;
    // Four sampled stills across the section; the fifth — the
    // LAST FRAME — is captured at the section's end itself, in
    // finishSection below (the analyzeSection cap is 5 stills).
    const STILL_FRACTIONS = [0.1, 0.32, 0.54, 0.76];
    let meter: SectionAudioMeter | null = null;
    void setupSectionAudio().then((m) => {
      if (cancelled) {
        teardownSectionAudio(m);
        return;
      }
      meter = m;
    });
    let index = sectionIndexRef.current;
    let startedAt = performance.now();
    let stills: Array<{ dataBase64: string; atSec: number }> = [];
    let grabbed = 0;
    let shownSec = -1;
    setSectionCapture({ index: index + 1, elapsed: 0 });
    const finishSection = () => {
      index += 1;
      sectionIndexRef.current = index;
      const audio =
        meter && !meter.lost && sectionAudioComplete(meter, secs)
          ? finalizeSectionAudio(meter, secs)
          : null;
      // The LAST FRAME: one final still captured right here, at
      // the section's end, so the section's last still IS its
      // last frame (the sampled fractions stop short of the
      // end). If that capture fails, the last sampled still
      // stands as the last frame instead. The track snapshot is
      // taken in this same moment, so the positions the agent
      // receives are positions in the last frame.
      const endB64 = captureFrame();
      if (endB64) {
        stills.push({
          dataBase64: endB64,
          atSec: Math.round(secs * 10) / 10,
        });
      }
      const lastStill = stills[stills.length - 1];
      const lastFrame = {
        atSec: lastStill ? lastStill.atSec : secs,
        stillIndex: Math.max(0, stills.length - 1),
      };
      const tracksAtEnd = buildTracksPayload();
      if (stills.length >= 2 && !liveBusyRef.current) {
        liveBusyRef.current = true;
        sectionMutateRef.current({
          frames: stills,
          secs,
          audio,
          audioLine: sectionAudioLine(audio),
          index,
          lastFrame,
          tracksAtEnd,
        });
      }
      startedAt = performance.now();
      stills = [];
      grabbed = 0;
      shownSec = -1;
      if (meter) resetSectionAudio(meter);
      setSectionCapture({ index: index + 1, elapsed: 0 });
    };
    const tick = () => {
      if (cancelled) return;
      const elapsed = (performance.now() - startedAt) / 1000;
      if (meter) sampleSectionAudio(meter, elapsed);
      while (grabbed < STILL_FRACTIONS.length) {
        const frac = STILL_FRACTIONS[grabbed];
        if (frac === undefined || elapsed < frac * secs) break;
        const b64 = captureFrame();
        if (b64) {
          stills.push({
            dataBase64: b64,
            atSec: Math.round(elapsed * 10) / 10,
          });
        }
        grabbed += 1;
      }
      if (elapsed >= secs) {
        finishSection();
        return;
      }
      const wholeSec = Math.floor(elapsed);
      if (wholeSec !== shownSec) {
        shownSec = wholeSec;
        setSectionCapture({ index: index + 1, elapsed: wholeSec });
      }
    };
    const id = window.setInterval(tick, 250);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      teardownSectionAudio(meter);
      setSectionCapture(null);
    };
    // The audio helpers above are plain hook functions over
    // refs; the engine restarts on the engagement inputs below,
    // which is the behavior the comments describe.
  }, [sectionsEngaged, sectionSecs, captureFrame, buildTracksPayload]);

  return {
    analysisMode,
    analysisModeRef,
    sectionSecs,
    sectionSecsRef,
    setAnalysisMode,
    setSectionSecs,
    sectionCapture,
    sectionReadout,
  };
}
