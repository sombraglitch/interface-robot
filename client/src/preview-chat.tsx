// The chat preview card: a small live read view beside the orb into
// the chat page's conversation (the same session-only entry list the
// chat page renders). It is a VIEW, not a second conversation: it
// sends nothing (the input bar belongs to the Interface Robot), and
// expanding hands off to the real chat page via chat.show. Dragging,
// spot persistence, and card chrome come from the shared preview
// shell (preview-shell.tsx), same chip-arrangement doc.
import { PreviewShell } from "./preview-shell";
import type { PreviewCommandId } from "./preview-commands";
import type { PreviewSpot } from "./preview-drag";
import type { PreviewShellDeclaration } from "./preview-piece";

export interface ChatPreviewEntry {
  question: string;
  answer?: string;
  status: "pending" | "answered" | "failed";
  error?: string;
}

export function ChatPreviewCard({
  entries,
  spot,
  declaration,
  onSpotChange,
  onCommand,
}: {
  entries: readonly ChatPreviewEntry[];
  /** Persisted spot (left/top percents); null = default anchor. */
  spot?: PreviewSpot | null;
  /** UI Manager host-primitive declaration (kind + tokens only). */
  declaration?: PreviewShellDeclaration;
  /** Called on drag end with the new persisted spot. */
  onSpotChange?: (spot: PreviewSpot) => void;
  /** Runs a preview command by id (close / fullscreen / move). */
  onCommand: (id: PreviewCommandId, value?: string) => void;
}) {
  const tail = entries.slice(-3);

  return (
    <PreviewShell
      kind="chat"
      statusText={
        entries.length === 0
          ? "empty"
          : `${entries.length} exchange${entries.length === 1 ? "" : "s"}`
      }
      spot={spot}
      accent={declaration?.accent}
      size={declaration?.size}
      zone={declaration?.zone}
      onSpotChange={onSpotChange}
      onCommand={onCommand}
    >
      {tail.length === 0 ? (
        <p className="font-mono text-[10px] leading-tight text-[var(--dim)]">
          No conversation yet — tap to open chat.
        </p>
      ) : (
        <div className="flex h-full flex-col gap-1.5 overflow-hidden">
          {tail.map((entry, i) => (
            <div key={i} className="min-w-0">
              <p className="break-words text-[11px] leading-snug text-[var(--dim)]">
                {entry.question}
              </p>
              <p className="break-words text-[11px] leading-snug text-[var(--text)]">
                {entry.status === "answered"
                  ? (entry.answer ?? "")
                  : entry.status === "failed"
                    ? (entry.error ?? "Failed")
                    : "…"}
              </p>
            </div>
          ))}
        </div>
      )}
    </PreviewShell>
  );
}
