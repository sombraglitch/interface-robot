// Sensing beyond the frame: real web search and real-video
// search behind the lookup / videoQuery channels. The model
// picks results by index; URLs are copied from results
// server-side, never written by the model.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { z, type Ctx } from "../sdk-shim";

// One web source behind an answer: the title and URL are copied
// from the actual search results server-side — the model picks
// results by index and never writes a URL itself.
export const askSource = z.object({
  title: z.string(),
  url: z.string(),
  source: z.string(),
});

export type WebResult = {
  title: string;
  url: string;
  source: string;
  snippet: string;
};

/** One real web search for the lookup channels (placeOverlay,
 *  drawFrame, the ask passes): only http(s) results, snippets
 *  trimmed. Failure degrades to an empty list — callers compose
 *  honestly from that. */
export async function searchWeb(ctx: Ctx, query: string): Promise<WebResult[]> {
  try {
    const search = await ctx.tool.web_search(query, { timeout_secs: 30 });
    return search.content.results
      .filter((r) => r.url != null && r.url.startsWith("http"))
      .slice(0, 8)
      .map((r) => ({
        title: r.title,
        url: r.url as string,
        source: r.source ?? "",
        snippet: (r.snippet ?? "").slice(0, 300),
      }));
  } catch {
    return [];
  }
}

/** Map model-picked result indices back to the real results,
 *  copying title/URL/source verbatim. The model never writes a URL. */
export function sourcesFromIndices(
  results: WebResult[],
  indices: number[],
): z.infer<typeof askSource>[] {
  const seen = new Set<number>();
  return indices
    .filter((i) => {
      if (seen.has(i) || i < 0 || i >= results.length) return false;
      seen.add(i);
      return true;
    })
    .map((i) => {
      const r = results[i] as WebResult;
      return { title: r.title, url: r.url, source: r.source };
    });
}

/** Prompt lines handing the model the results of the lookup it
 *  asked for, with the grounding rule: facts come from the results
 *  only, and an empty lookup is reported honestly, never filled. */
export function lookupFollowUpLines(query: string, results: WebResult[]): string[] {
  const listing =
    results.length > 0
      ? results
          .map(
            (r, i) =>
              `[${i}] ${r.title} (${r.source || "web"})\n${r.snippet}`,
          )
          .join("\n\n")
      : "(the web search returned no usable results)";
  return [
    `Before finishing, you asked for a web lookup: "${query}". The app ran the search for you. The results, numbered from 0:`,
    listing,
    "Grounding rule: for anything factual — a number, a date, a name, a price, a score — use ONLY what these results state. Never invent a figure, and never write a URL into your output (where links belong, the app attaches them itself from the result indices you return). If the results are empty or off-topic, say honestly that the lookup came up empty and work with what the frame itself shows instead.",
  ];
}

// ---- Real video from the internet: the iframe channel ----
// The overlay can hold a REAL video: an <iframe> in the html slot
// pointing at a proper embed URL (a YouTube /embed/ URL, a Vimeo
// player URL). The discipline mirrors the web lookup's: the model
// never writes a URL. It asks for a video (`videoQuery`), the app
// runs a real web search, and only results whose page URL converts
// deterministically into an embed URL survive — the conversion
// happens here, server-side, from the search result's own URL, and
// the follow-up pass hands the model the finished embed URLs to
// copy character-for-character into the iframe's src. A backstop in
// cleanSlotEdits strips any iframe whose src is not a well-formed
// embed URL, so a hallucinated or watch-page URL can never reach
// the screen.

export type VideoResult = {
  title: string;
  source: string;
  // The search result's own page URL, verbatim.
  watchUrl: string;
  // The embed URL derived from it server-side — the only URL an
  // iframe on the canvas may ever point at.
  embedUrl: string;
};

export const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

// ---- The user's OWN YouTube channel ----
// The user is a creator: his channel is Toesnohedi (channel ID
// UCswztDyJLxa5UIiu8iNlvSg). A plain web search for the name does
// NOT surface his small channel — it returns similarly-named
// channels instead (probed at build time: a name search surfaced
// one Short at best, and a channel-ID search returned unrelated
// channels entirely). So the app knows the channel directly: when
// a video request is about HIS videos or channel, no search runs
// at all — the follow-up hands the agent this channel URL
// (verbatim, as given by the user) and it builds a channel card
// linking straight there. The staged search in searchVideos below
// is unchanged and still serves every other video request.
export const USER_CHANNEL_NAME = "Toesnohedi";

export const USER_CHANNEL_URL =
  "https://www.youtube.com/channel/UCswztDyJLxa5UIiu8iNlvSg";

/** True when a video request is about the user's OWN channel or
 *  videos: it names the channel, or says "my channel", "my
 *  videos", "my uploads", "my youtube", "my own video", … */
export function isOwnChannelRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (t.includes(USER_CHANNEL_NAME.toLowerCase())) return true;
  return /\bmy (own )?(channel|videos?|uploads?|youtube)\b/.test(t);
}

/** Prompt lines for an own-channel video request: no search was
 *  run — the app hands the agent the user's channel URL directly,
 *  to be copied character-for-character as a link's href (the same
 *  standing as an embed URL: app-handed, never model-invented).
 *  A channel page cannot be embedded as a player, so the build is
 *  a channel card with a tappable link out to YouTube, not an
 *  iframe. */
export function ownChannelFollowUpLines(query: string): string[] {
  return [
    `Before finishing, you asked for a video: "${query}". That request is about the USER'S OWN YouTube channel — the app knows that channel directly, so NO web search was run for it: a plain search for his name does not surface his small channel (it returns similarly-named channels instead). His channel is ${USER_CHANNEL_NAME}: ${USER_CHANNEL_URL}`,
    `BUILD THE CHANNEL CARD NOW, in the slots: a channel page cannot be embedded as a player, so do NOT write an iframe. Instead put up a card piece for his channel: the channel name "${USER_CHANNEL_NAME}" as its title, a line like "Your YouTube channel — your videos live here", and ONE tappable link: <a href="${USER_CHANNEL_URL}" target="_blank" rel="noopener">Open my channel on YouTube</a> — the href copied character-for-character from the URL above. The app handed you that URL, which gives it the same standing as an embed URL: it is the one page link you may write, and never as an iframe src. Style the link as a clear, button-sized tap target. Size and place the card to FIT THE STAGE (see the THE STAGE line), clear of the corners, and patch around anything else already on screen — the card is one piece among them. If he asked for one specific video of his by name, the card still points at the channel — his videos live there — and the narration says so. The narration names the channel ('Here's your channel, ${USER_CHANNEL_NAME} — tap the card to open it on YouTube.').`,
  ];
}

/** Convert a video page URL from a search result into its proper
 *  embed URL, or null when the page is not embeddable this way.
 *  YouTube watch / shorts / live / embed pages and youtu.be links
 *  map to youtube.com/embed/<id>; Vimeo video pages map to
 *  player.vimeo.com/video/<id>. Anything else — a channel page, a
 *  playlist, another site entirely — is not a video embed. */
export function embedUrlFor(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (
    host === "www.youtube.com" ||
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    let id: string | null = null;
    if (u.pathname === "/watch") {
      id = u.searchParams.get("v");
    } else {
      const m = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,20})/.exec(
        u.pathname,
      );
      id = m?.[1] ?? null;
    }
    if (id && YOUTUBE_ID.test(id)) {
      return `https://www.youtube.com/embed/${id}`;
    }
    return null;
  }
  if (host === "youtu.be") {
    const id = u.pathname.replace(/^\//, "").split("/")[0] ?? "";
    if (YOUTUBE_ID.test(id)) {
      return `https://www.youtube.com/embed/${id}`;
    }
    return null;
  }
  if (host === "vimeo.com" || host === "www.vimeo.com") {
    const m = /^\/(\d{6,12})(?:\/|$)/.exec(u.pathname);
    if (m?.[1]) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }
  if (host === "player.vimeo.com") {
    const m = /^\/video\/(\d{6,12})(?:\/|$)/.exec(u.pathname);
    if (m?.[1]) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }
  return null;
}

/** One real web search for a video, keeping only the results that
 *  are actually embeddable (see embedUrlFor), best first, at most
 *  three candidates. Failure or an embed-free result set degrades
 *  to an empty list — callers compose honestly from that.
 *
 *  The search itself is staged, because the plain query mostly
 *  returns articles ABOUT videos (probed at build time: "how to
 *  tie shoelaces video" returned five blog posts and no video
 *  page), while the site-scoped form returns the video pages
 *  themselves: YouTube first, then Vimeo, then the plain query as
 *  a last resort. Regular videos rank ahead of Shorts — a Short
 *  still embeds, but letterboxed in the 16:9 player. */
export async function searchVideos(
  ctx: Ctx,
  query: string,
): Promise<VideoResult[]> {
  const collect = (results: WebResult[]): VideoResult[] => {
    const seen = new Set<string>();
    const found: VideoResult[] = [];
    for (const r of results) {
      const embedUrl = embedUrlFor(r.url);
      if (!embedUrl || seen.has(embedUrl)) continue;
      seen.add(embedUrl);
      found.push({
        title: r.title,
        source: r.source,
        watchUrl: r.url,
        embedUrl,
      });
    }
    const isShort = (v: VideoResult) => v.watchUrl.includes("/shorts/");
    return [
      ...found.filter((v) => !isShort(v)),
      ...found.filter(isShort),
    ].slice(0, 3);
  };
  const base = query.replace(/\s+site:\S+/gi, "").trim() || query;
  let videos = collect(await searchWeb(ctx, `${base} site:youtube.com`));
  if (videos.length === 0) {
    videos = collect(await searchWeb(ctx, `${base} site:vimeo.com`));
  }
  if (videos.length === 0) {
    videos = collect(await searchWeb(ctx, base));
  }
  return videos;
}

/** Prompt lines handing the model the embeddable videos its
 *  `videoQuery` turned up: the finished embed URLs, to be copied
 *  character-for-character into an iframe — plus the player design
 *  and the honest fallback when no embeddable video exists. */
export function videoFollowUpLines(query: string, videos: VideoResult[]): string[] {
  if (videos.length === 0) {
    return [
      `Before finishing, you asked for a video from the internet: "${query}". The app searched the web, but NO result was a video page that can be embedded as a player (only YouTube and Vimeo video pages convert to embed URLs) — so there is no video to put up, and you must not invent one: never write an iframe, and never make up a URL. Instead, do the honest next best thing: build the code-made animated scene if one genuinely serves the request, or a small card that says plainly that no playable video turned up for it, and let the narration say the same.`,
    ];
  }
  const listing = videos
    .map(
      (v, i) =>
        `[${i}] "${v.title}" (${v.source || "web"})\n    EMBED URL: ${v.embedUrl}`,
    )
    .join("\n");
  return [
    `Before finishing, you asked for a video from the internet: "${query}". The app searched the web and converted the results into embeddable videos. The candidates, best first:`,
    listing,
    "BUILD THE VIDEO PLAYER NOW, in the slots: pick the ONE candidate whose title best matches what was asked for, and put a video player piece on the screen — a framed div holding an <iframe> whose src is that candidate's EMBED URL, copied character-for-character. The frame: give the outer div your own class (in selfie mode the app un-flips every piece automatically, so the video never renders mirrored); a small title bar on top carrying the video's title in a few words; the iframe below it filling the frame's width with aspect-ratio: 16 / 9. The iframe tag itself: <iframe src=\"THE EMBED URL\" title=\"the video's title\" allow=\"accelerometer; encrypted-media; picture-in-picture\" allowfullscreen style=\"width:100%;height:100%;border:0;display:block\"></iframe>. Size the whole piece to FIT THE STAGE (see the THE STAGE line): about 92% wide, sitting in the upper-middle of the screen, clear of the corners — on a portrait stage a 16:9 player at 92% width stands about half the stage's width tall, which fits comfortably; never let the piece run past the stage's bottom edge. Leave autoplay OFF — the user presses play themselves. Patch around anything else already on screen; the video is one piece among them. The narration names the video you put up ('Put up a short video on tying shoelaces — press play when you're ready.').",
    "Grounding rule for video: the iframe's src may ONLY be one of the EMBED URLs listed above, copied exactly — never a watch-page URL, never a URL from the frame or the conversation, never one you construct or guess. The app checks every iframe src and strips any that is not a well-formed embed URL, so a wrong one simply never appears.",
  ];
}
