// The canvas preview card: a small live miniature beside the orb of
// the stage's FEED (camera/video/photo — a second <video> on the same
// MediaStream, or the same photo URL). It is deliberately feed-only:
// the agent's overlay windows are live DOM with running scripts and
// cannot be cloned or remounted into a miniature honestly (a cloned
// snapshot would be a dead fake), so the miniature shows the picture
// the stage sees; tap-to-expand lands on the canvas page itself.
// Blank means blank: no source, or mirror mode hiding the feed on
// the stage, renders an empty card (the stream is not attached
// while hidden, matching the stage's own privacy behavior).
import { useEffect, useRef } from "react";
import { PreviewShell } from "./preview-shell";
import {
  canvasPreviewStatus,
  type CanvasPreviewSource,
  type PreviewSpot,
} from "./preview-drag";

export function CanvasPreviewCard({
  source,
  feedHidden,
  mirrored,
  photoUrl,
  getStream,
  spot,
  onSpotChange,
  onClose,
  onExpand,
}: {
  source: CanvasPreviewSource;
  /** Mirror mode: the stage hides the feed, so the preview is blank
   *  (and never attaches the stream) exactly like the stage. */
  feedHidden: boolean;
  mirrored: boolean;
  photoUrl?: string | null;
  /** The stage video's live MediaStream, read at attach time. */
  getStream: () => MediaStream | null;
  spot?: PreviewSpot | null;
  onSpotChange?: (spot: PreviewSpot) => void;
  onClose: () => void;
  onExpand: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shown = canvasPreviewStatus(source, feedHidden);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || shown === "blank" || shown === "photo") return;
    const stream = getStream();
    if (stream) video.srcObject = stream;
    return () => {
      video.srcObject = null;
    };
  }, [getStream, shown]);

  const statusText =
    shown === "blank"
      ? "blank"
      : shown === "camera"
        ? "● live camera"
        : shown === "video"
          ? "● video"
          : "photo";

  return (
    <PreviewShell
      kind="canvas"
      title="Canvas"
      statusText={statusText}
      expandAria="Expand the canvas preview"
      closeAria="Close the canvas preview"
      bodyAria="Expand the canvas preview to the canvas page"
      moveAria="Move canvas preview"
      spot={spot}
      onSpotChange={onSpotChange}
      onClose={onClose}
      onExpand={onExpand}
    >
      {shown === "blank" ? (
        <div className="flex h-full items-center justify-center">
          <p className="font-mono text-[10px] leading-tight text-[var(--dim)]">
            Blank canvas
          </p>
        </div>
      ) : shown === "photo" ? (
        photoUrl ? (
          <img
            src={photoUrl}
            alt="Canvas photo feed"
            className={`h-full w-full object-cover${
              mirrored ? " -scale-x-100" : ""
            }`}
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <p className="font-mono text-[10px] leading-tight text-[var(--dim)]">
              Blank canvas
            </p>
          </div>
        )
      ) : (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Canvas feed preview"
          className={`h-full w-full object-cover${
            mirrored ? " -scale-x-100" : ""
          }`}
        />
      )}
    </PreviewShell>
  );
}
