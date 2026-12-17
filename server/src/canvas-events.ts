// Canvas change bridge: server-side subscriber registry for the
// SSE push that tells an open client its canvas slots changed
// underneath it (a delegated import landing, a save from another
// surface). Kept dependency-free so actions can emit without
// importing the HTTP layer: server.ts subscribes transports,
// canvas-state.ts emits.

type Listener = (reason: string) => void;

const listeners = new Set<Listener>();

export function subscribeCanvasChanges(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitCanvasChanged(reason: string): void {
  for (const fn of [...listeners]) {
    try {
      fn(reason);
    } catch {
      // A dead transport unsubscribes itself on abort; never let
      // one subscriber break the save that triggered the event.
    }
  }
}
