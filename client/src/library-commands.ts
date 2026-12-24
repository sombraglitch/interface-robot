// The library apps' operation registry: one definition of which ops each
// built-in app accepts from the agent, shared by the server catalog
// (validation in cleanLibraryResult) and pinned against the client exec
// implementations by test. Internal ops are foundation-only (the timer
// chain's proof/arm calls) and never agent-invocable. Pure data.

export const LIBRARY_APP_IDS = [
  "calculator",
  "notes",
  "timer",
  "weather",
  "media",
] as const;
export type LibraryAppId = (typeof LIBRARY_APP_IDS)[number];

/** Ops the agent may invoke (validated server-side, executed client-side). */
export const LIBRARY_AGENT_OPS: Record<LibraryAppId, readonly string[]> = {
  calculator: ["calculate", "clear"],
  notes: ["append", "note", "replace", "read", "clear"],
  timer: ["start", "set", "stopwatch", "pause", "reset", "read"],
  weather: ["check", "refresh", "read"],
  media: ["load", "open", "stop", "analyze", "ask", "read"],
};

/** Ops only the client foundation calls (autonomous chains, proof pins).
 *  Deliberately NOT in the server catalog: the agent can never invoke
 *  them through a pass. */
export const LIBRARY_INTERNAL_OPS: Record<LibraryAppId, readonly string[]> = {
  calculator: [],
  notes: ["appendProof", "updateProof"],
  timer: ["armChain", "disarmChain"],
  weather: [],
  media: [],
};
