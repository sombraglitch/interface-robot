// The feed pause/resume commands: the Camera tab's Pause feed control by
// stable id. The App listens for these ids on interface-robot:feed-command
// and runs them through Record handlers keyed by FeedCommandId, so a
// registry row without a handler is a compile error.
//
// Off-feed rule (enforced by the App): when source === "none", both
// descriptors are inactive and invoking either is an honest no-op — it
// never wakes the camera or starts a feed.
//
// Pure data — no imports.

export const FEED_COMMANDS = [
  {
    id: "feed.pause",
    label: "Pause feed",
    aria: "Pause the feed",
  },
  {
    id: "feed.resume",
    label: "Resume feed",
    aria: "Resume the feed",
  },
] as const;

export type FeedCommandId = (typeof FEED_COMMANDS)[number]["id"];

export const FEED_COMMAND_EVENT = "interface-robot:feed-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function feedCommandMeta(
  id: string,
): (typeof FEED_COMMANDS)[number] | undefined {
  return FEED_COMMANDS.find((c) => c.id === id);
}
