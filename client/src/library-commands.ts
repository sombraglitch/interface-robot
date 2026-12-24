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

/** Fields an agent op cannot run without (enforced server-side in
 *  cleanLibraryResult before dispatch; the client execs keep honest
 *  fallthrough lines as defense in depth). Ops not listed need no
 *  fields. `seconds` means a finite number rounding to >= 1.
 *  `notes.replace` text may be "" (present-as-string): the exec
 *  treats that as clearing the pad, which stays reachable. */
export const LIBRARY_REQUIRED_PARAMS: Record<
  LibraryAppId,
  Partial<Record<string, readonly ("expression" | "text" | "seconds" | "url")[]>>
> = {
  calculator: { calculate: ["expression"] },
  notes: { append: ["text"], note: ["text"], replace: ["text"] },
  timer: { start: ["seconds"], set: ["seconds"] },
  weather: {},
  media: { load: ["url"], ask: ["text"] },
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
