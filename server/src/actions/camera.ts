// The camera / vision domain: asking about a region or the
// whole scene, the Live AI analysis loop (frames and sections),
// media analysis, item identification, noticing reactions, and
// the saved captures + question history they leave behind.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { desc, eq } from "drizzle-orm";
import * as schema from "../schema";
import { loadGuides } from "./map";
import type { GuideSet } from "./map";
import {
  askSource,
  lookupFollowUpLines,
  searchWeb,
  sourcesFromIndices,
} from "./search";
import {
  MAX_TARGETS,
  cameraState,
  cleanTargeting,
  cleanWorldObjects,
  conversationLines,
  conversationTurn,
  drawResultWorldObject,
  facingLines,
  gridContextLines,
  okResponse,
  scenarioOffer,
  targetingLines,
  targetingState,
  targetingStateFromModel,
  trackerId,
  trackingLines,
  trackingOrder,
  worldObject,
} from "./shared";

export const askResponse = z.object({
  id: z.number(),
  label: z.string(),
  answer: z.string(),
  // The web sources the answer rests on when the agent looked the
  // question up (empty when the frame itself answered it).
  sources: z.array(askSource),
});

// Media analysis (the Media library app, on request only): the
// client sends stills it grabbed from the file the user opened —
// the photo itself, or frames sampled across a video — plus the
// user's question when they asked one. Nothing is persisted: the
// file is the user's, the analysis is session conversation.
export const mediaAnalysisResponse = z.object({
  label: z.string(),
  answer: z.string(),
  sources: z.array(askSource),
});

export const mediaFrame = z.object({
  // One JPEG/PNG still, base64-encoded.
  dataBase64: z.string().min(100).max(3_000_000),
  mimeType: z.string(),
});

export const historyResponse = z.object({
  entries: z.array(
    z.object({
      id: z.number(),
      question: z.string(),
      answer: z.string(),
      label: z.string(),
      imageUrl: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

export const analyzeResponse = z.object({
  narration: z.string(),
  focusTrackId: z.number().nullable(),
  // The next-step offer for this pass, or null (see scenarioOffer).
  offer: scenarioOffer.nullable(),
  // The tracking gate after this pass (see trackingOrder above):
  // "on" / "off" when the agent switched tracking, null when it
  // left the gate exactly as it stands.
  tracking: trackingOrder.nullable(),
  // The active tracker after this pass (see trackerId above):
  // which tracker runs now, or null for no change.
  tracker: trackerId.nullable(),
  // The targeting system after this pass (see the targeting
  // schemas above): the full updated config with its locks
  // bound to live tracks, or null when the agent left the
  // system exactly as it stands.
  targeting: targetingState.nullable(),
  labels: z.array(
    z.object({
      trackId: z.number(),
      label: z.string(),
      note: z.string(),
      relevance: z.enum(["high", "medium", "low"]),
    }),
  ),
  // The full 3D-grid object list after this pass (see the
  // grid-object channel above): the agent may place, move, or
  // remove objects by id at real grid coordinates.
  worldObjects: z.array(worldObject).max(12),
});

export const itemInfoResponse = z.object({
  identified: z.boolean(),
  name: z.string(),
  category: z.string(),
  detail: z.string(),
  priceRange: z.string().nullable(),
  facts: z.array(z.string()),
  links: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      source: z.string(),
    }),
  ),
});

// The reaction foundation (step 1 of the scanner build,
// 2026-12-11): when the camera notices anything — a thing
// entering the feed or held up to it — the avatar is prompted
// to react. The client notices on-device (notice.ts: baseline
// scene, persistence, cooldowns) and reacts instantly with a
// local line; this pass is the naming half — it reads a crop
// of the noticed thing and returns what it is plus the
// robot's one-line reaction, which replaces the local line in
// the bubble (and is spoken, when voice is on). No scanner
// app, no tab, no label on the feed yet: noticing and
// reacting is the foundation the later steps build on.
export const reactResponse = z.object({
  // What the thing is, in a few words ("hex nut", "coffee
  // mug", "a person"). Null when the crop honestly can't be
  // named — the line then admits it instead of guessing.
  name: z.string().min(1).max(60).nullable(),
  // The robot's reaction line for its speech bubble: one
  // short spoken-style sentence that names the thing.
  line: z.string().min(1).max(160),
  // The face the avatar wears for the named reaction.
  face: z.enum(["curious", "excited", "happy", "silly", "proud", "calm"]),
});

export const captureResponse = z.object({
  id: z.number(),
  label: z.string(),
  note: z.string(),
  imageUrl: z.string().nullable(),
});

export const captureListResponse = z.object({
  entries: z.array(
    z.object({
      id: z.number(),
      label: z.string(),
      note: z.string(),
      imageUrl: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

/** Second pass of a sensing ask: the first pass looked at the image
 *  and asked for a web lookup instead of stopping at what it could
 *  see. This runs the search and composes the final answer from
 *  what the frame showed plus what the web says — in the agent's
 *  own voice ("Can't see outside from this dining room, so I
 *  checked: …") — and returns the sources it rests on. */
export async function finishAskWithLookup(
  ctx: Ctx,
  args: {
    question: string;
    scopeLine: string;
    firstNote: string;
    lookupQuery: string;
    guides: GuideSet,
    passId: string,
    history?: z.infer<typeof conversationTurn>[] | undefined;
    facing?: "user" | "environment" | undefined;
    image: {
      dataBase64: string;
      mimeType: "image/jpeg" | "image/png";
      filename: string;
      caption: string;
    };
  },
): Promise<{ label: string; answer: string; sources: z.infer<typeof askSource>[] }> {
  const results = await searchWeb(ctx, args.lookupQuery);
  const composed = await ctx.inference.complete(
    [
      "You are the sensing agent inside a live camera app. The attached image is what your camera sees right now.",
      args.scopeLine,
      ...facingLines(args.facing),
      ...conversationLines(args.history ?? []),
      `The user asks: "${args.question}"`,
      `When you looked at the image, this is what you noted: "${args.firstNote}"`,
      ...lookupFollowUpLines(args.lookupQuery, results),
      "Now give the final answer, in your own voice, combining both sources: say briefly what the camera shows when it matters, then give the looked-up answer plainly — the way a present, helpful agent would say it out loud ('Can't see outside from this dining room, so I checked: it's 54° and sunny in Springdale, heading up to 68 this afternoon.'). Two or three short sentences, plain language, no filler, no 'as an AI'. Name the place the results actually describe when the question is place-dependent.",
      "Also give a short label (2-4 words) naming the answer's main subject.",
      "linkIndices: the indices of up to 3 results this answer rests on — the ones the user would most want to open. Empty when the search came up empty.",
      ...args.guides.extras(args.passId, []),
    ].join("\n"),
    {
      schema: z.object({
        label: z.string().min(1).max(60),
        answer: z.string().min(1).max(1200),
        linkIndices: z.array(z.number().int().min(0).max(7)).max(3),
      }),
      images: [
        {
          dataBase64: args.image.dataBase64,
          mimeType: args.image.mimeType,
          filename: args.image.filename,
          caption: args.image.caption,
        },
      ],
      timeout_secs: 60,
    },
  );
  return {
    label: composed.label,
    answer: composed.answer,
    sources: sourcesFromIndices(results, composed.linkIndices),
  };
}

export const cameraActions = {
  askAboutRegion: defineAction({
    description:
      "Answers a user's question about a cropped region of their camera feed, as one turn of a continuing conversation: the request carries this session's earlier exchanges and the agent answers with that memory, so follow-ups resolve against what was already said. The request also carries the camera facing, so the agent knows when the feed is the selfie (front) camera — where the person in frame is most likely the user themselves, the person holding the phone — and addresses them as the user. The agent senses with more than the crop: when the question needs facts the crop cannot hold (a price, news, a schedule, facts about the thing in view), it asks for a web lookup, the action searches, and a second pass composes the final answer from the crop plus the results, returning the sources it rests on. Saves the Q&A to history.",
    request: z.object({
      // JPEG/PNG crop of the tapped tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      question: z.string().trim().min(1).max(500),
      // This session's earlier exchanges (oldest first), so the
      // answer can build on them. Session-only: the client holds
      // the transcript and sends it per call; nothing is kept
      // server-side between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one.
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: askResponse,
    async handler(ctx, args): Promise<z.infer<typeof askResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The region image must be a JPEG or PNG.");
      }
      const image = {
        dataBase64: args.imageBase64,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: "region-crop.jpg",
        caption: "Crop of the tapped tracked rectangle",
      };
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a live camera app, answering a question about one rectangle the user tapped. The attached image is a crop from inside that rectangle. The camera is your eyes — not your only source: you also have the web, and you choose how to answer.",
          ...facingLines(args.facing),
          ...conversationLines(args.history),
          `The user asks: "${args.question}"`,
          "First, see: if this crop itself answers the question, answer it directly — concrete and brief, one or two short sentences, plain language, no filler — and leave lookupQuery empty.",
          "If the question asks for something the crop cannot show — what the thing is worth, a fact about it, news, a schedule, anything about the world beyond this crop — do NOT stop at saying you can't see it. Instead set lookupQuery to a short web search phrase that would answer it (name the specific thing you identified in the crop when that helps, e.g. 'Toyota Camry 2021 typical price'), and put in `answer` one short line about what the crop shows that's relevant. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-4 words) naming the main thing in the crop, suitable for pinning to the rectangle as an AR tag.",
          "If the crop is too blurry or empty to identify anything, say so honestly in the answer, use the label 'Unclear region', and leave lookupQuery empty.",
          ...guides.extras("pass-region", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images: [image],
          timeout_secs: 60,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const looked = await finishAskWithLookup(ctx, {
          guides,
          passId: "pass-region",
          question: args.question,
          scopeLine:
            "The image is a crop from inside one tracked rectangle the user tapped on their live feed.",
          firstNote: first.answer,
          lookupQuery: first.lookupQuery.trim(),
          history: args.history,
          facing: args.facing,
          image,
        });
        label = looked.label;
        answer = looked.answer;
        sources = looked.sources;
      }

      const db = ctx.db<typeof schema>();
      const blobKey = `region-crops/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        // History still works without the thumbnail.
        storedKey = null;
      }

      const inserted = await db
        .insert(schema.regionQuestions)
        .values({
          question: args.question,
          answer,
          label,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.regionQuestions.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that answer. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id, label, answer, sources };
    },
  }),

  askAboutScene: defineAction({
    description:
      "Answers a user's question about the whole camera scene ('what is that?' with no rectangle picked), as one turn of a continuing conversation: the request carries this session's earlier exchanges and the agent answers with that memory, so follow-ups resolve against what was already said. The request also carries the camera facing, so the agent knows its point of view: on the selfie (front) camera the person in frame is most likely the user themselves; on the rear camera it is watching what the user sees. The agent senses with more than the frame: when the question needs facts the frame cannot hold — the weather outside an indoor frame, news, scores, prices — it asks for a web lookup, the action searches, and a second pass composes the final answer from the scene plus the results, returning the sources it rests on. Saves the Q&A to history.",
    request: z.object({
      // Full-frame JPEG/PNG snapshot, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      question: z.string().trim().min(1).max(500),
      // This session's earlier exchanges (oldest first), so the
      // answer can build on them. Session-only: the client holds
      // the transcript and sends it per call; nothing is kept
      // server-side between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: askResponse,
    async handler(ctx, args): Promise<z.infer<typeof askResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const image = {
        dataBase64: args.imageBase64,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: "scene-frame.jpg",
        caption: "Full frame from the live camera feed",
      };
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a live camera app. The attached image is a full frame from the live feed; the user is asking about the scene as a whole — they did not pick any particular object. The camera is your eyes — not your only source: you also have the web, and you choose how to answer.",
          ...facingLines(args.facing),
          ...conversationLines(args.history),
          `The user asks: "${args.question}"`,
          "First, see: if the frame itself answers the question, answer it directly — name the main thing or activity the question is most likely about, concretely and briefly, one to three short sentences, plain language, no filler — and leave lookupQuery empty. If the question is a bare 'what is that?', describe the main subject of the scene.",
          "If the question asks for something this frame cannot show — the weather outside when the camera is indoors, news, a score, a price, when a place opens, facts about a thing in view, anything about the world beyond this frame — do NOT stop at saying you can't see it from here. Instead set lookupQuery to a short web search phrase that would answer it, and put in `answer` one short line about what the frame shows that's relevant (e.g. that you're looking at an indoor dining room with no view outside). For place-dependent questions (the weather, anything nearby), name the place in the query when you know where the user is. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-4 words) naming the main subject of the scene.",
          "If the frame is too blurry or dark to make anything out, say so honestly in the answer, use the label 'Unclear scene', and leave lookupQuery empty.",
          ...guides.extras("pass-scene", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images: [image],
          timeout_secs: 60,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const looked = await finishAskWithLookup(ctx, {
          guides,
          passId: "pass-scene",
          question: args.question,
          scopeLine:
            "The image is a full frame from the user's live camera feed; the question is about the scene as a whole.",
          firstNote: first.answer,
          lookupQuery: first.lookupQuery.trim(),
          history: args.history,
          facing: args.facing,
          image,
        });
        label = looked.label;
        answer = looked.answer;
        sources = looked.sources;
      }

      const db = ctx.db<typeof schema>();
      const blobKey = `scene-frames/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }

      const inserted = await db
        .insert(schema.regionQuestions)
        .values({
          question: args.question,
          answer,
          label,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.regionQuestions.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that answer. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id, label, answer, sources };
    },
  }),

  analyzeMedia: defineAction({
    description:
      "Analyzes a file the user opened in the Media library app — ONLY when the user asks (the Analyze button, or an analyze/ask library action): the client sends stills it grabbed from the file (the photo itself for an image; frames sampled in order across a video) and the agent says what's in it, or answers the user's specific question about it, as one turn of a continuing conversation (the request carries this file's earlier analysis exchanges). When the answer needs facts the stills cannot hold (what a recognized item is worth, facts about a place shown), the agent asks for a web lookup and a second pass composes the answer from the stills plus the results, returning the sources it rests on. Audio files cannot be listened to yet — there is no ear for them in this app — so for kind 'audio' the action returns that plainly, with the file facts the client measured (length, format). Nothing is persisted: no rows, no blobs — the file stays the user's and the analysis lives only in the session.",
    request: z.object({
      kind: z.enum(["image", "video", "audio"]),
      // The opened file's name, so answers can name it.
      fileName: z.string().trim().min(1).max(200),
      // Stills grabbed from the file client-side: one for an
      // image, up to five sampled in order across a video, none
      // for audio (nothing to see).
      frames: z.array(mediaFrame).max(5).default([]),
      // The user's specific question about the file, when they
      // asked one; absent = the opening "what's in this?" read.
      question: z.string().trim().min(1).max(500).optional(),
      // This file's earlier analysis exchanges (oldest first),
      // held by the client for the session; the server keeps
      // nothing between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Facts the client measured off an audio file itself
      // (its length, its format) — reported truthfully, never
      // dressed up as listening.
      audioFacts: z
        .object({
          durationSec: z.number().positive().max(86_400).optional(),
          format: z.string().trim().min(1).max(60).optional(),
        })
        .optional(),
    }),
    response: mediaAnalysisResponse,
    async handler(ctx, args): Promise<z.infer<typeof mediaAnalysisResponse>> {
      const guides = await loadGuides(ctx);
      if (args.kind === "audio") {
        // No inference runs: the agent cannot hear audio files,
        // and pretending otherwise would be inventing a
        // transcript. Report the measured facts and stop there.
        const facts: string[] = [];
        if (args.audioFacts?.durationSec != null) {
          const total = Math.round(args.audioFacts.durationSec);
          const mins = Math.floor(total / 60);
          const secs = total % 60;
          facts.push(
            mins > 0
              ? `it runs ${mins}:${String(secs).padStart(2, "0")}`
              : `it runs ${secs} seconds`,
          );
        }
        if (args.audioFacts?.format) {
          facts.push(`its format is ${args.audioFacts.format}`);
        }
        const factLine =
          facts.length > 0 ? ` What the file itself reports: ${facts.join(", and ")}.` : "";
        return {
          label: "Audio file",
          answer: `I can't listen to audio files yet — Media plays them, but there's no way for me to hear what's in "${args.fileName}", so I can't tell you what's said or played in it.${factLine}`,
          sources: [],
        };
      }

      if (args.frames.length === 0) {
        throw new Error(
          "No stills reached me from that file — try opening it again and tapping Analyze once it's showing.",
        );
      }
      for (const f of args.frames) {
        if (f.mimeType !== "image/jpeg" && f.mimeType !== "image/png") {
          throw new Error("Media stills must be JPEG or PNG.");
        }
      }
      const images = args.frames.map((f, i) => ({
        dataBase64: f.dataBase64,
        mimeType:
          f.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: `media-still-${i + 1}.jpg`,
        caption:
          args.kind === "video"
            ? `Still ${i + 1} of ${args.frames.length} sampled in order across the video file "${args.fileName}"`
            : `The photo file "${args.fileName}" the user opened`,
      }));
      const question = args.question ?? "What's in this file?";
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a media app. The user opened one of their own files in the Media app and — only because they asked — you are analyzing it now. You never analyze a file unasked.",
          args.kind === "video"
            ? `The attached images are stills sampled in order (first to last) from across the video file "${args.fileName}". You see sampled frames only — not every frame, and not the soundtrack: never claim you heard the audio or watched every second. Describe what the video shows across these frames, and when the scene or action changes between frames, say how it develops.`
            : `The attached image IS the file: the photo "${args.fileName}" the user opened.`,
          ...conversationLines(args.history),
          args.question
            ? `The user asks about this file: "${args.question}"`
            : "Give the full read of this file: what it is and what it shows, the main subjects, the setting, what happens (for a video: how it develops across the frames), any readable text, and anything notable or surprising. Concrete and specific — the details you actually see, not generic filler.",
          "Answer from the stills directly when they hold the answer — briefly and plainly, a few short sentences (a short list of details is fine on the opening read), no filler, no 'as an AI'.",
          "If the question — or, on the opening read, the obvious thing the user would want to know — needs a fact the stills cannot hold (what a recognized item is worth, facts about a specific product, car, or place shown), do NOT stop at describing. Set lookupQuery to a short web search phrase that would answer it (name the specific thing you identified, e.g. 'Toyota Camry 2021 typical price'), and put in `answer` one short line about what the stills show that's relevant. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-5 words) naming the file's main subject.",
          "If the stills are too blurry or dark to make anything out, say so honestly in the answer, use the label 'Unclear file', and leave lookupQuery empty.",
          ...guides.extras("pass-analyze-media", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images,
          timeout_secs: 90,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const firstImage = images[0];
        if (firstImage) {
          const looked = await finishAskWithLookup(ctx, {
            guides,
            passId: "pass-analyze-media",
            question,
            scopeLine:
              "The image is a still from a file the user opened in the Media app — the photo itself, or a frame sampled from their video.",
            firstNote: first.answer,
            lookupQuery: first.lookupQuery.trim(),
            history: args.history,
            image: firstImage,
          });
          label = looked.label;
          answer = looked.answer;
          sources = looked.sources;
        }
      }
      return { label, answer, sources };
    },
  }),

  analyzeFrame: defineAction({
    description:
      "Analyzes one full-frame snapshot from the live feed: returns a one-sentence narration of the scene, labels with relevance ratings for the tracked rectangles it recognizes, and the single most relevant track to focus on. The request carries the camera facing, so the agent knows its point of view: on the selfie (front) camera the person in frame is most likely the user themselves; on the rear camera it is watching what the user sees. It also carries the agent's next-step job: when a scenario is clearly underway in the frame (something cooking, a game mid-play, a room mid-cleanup), the pass may return an offer — the scenario named, the tool it calls for (a screen tool, or a short video explainer from the internet when the scenario is a show-me moment), and the build order for it — which the client shows as a small Put it up / No thanks card; the tool is built only if the user accepts. Offered, never forced; most passes return no offer. The request also carries the camera state: in mirror/TV mode the feed is hidden from the user's screen (the camera keeps running and the pass receives the frame exactly as usual), and the pass does feed-hidden authoring — it keeps watching, offers the same next steps from what it sees, the card appears on the blank stage, and the client announces the offer out loud (what it saw, what it is offering) since the user may not be reading the card. It also manages the 3D marker grid's objects: it receives the objects currently standing on the grid and returns the full updated list, so it can place, move, or remove points and shapes at real grid coordinates by id. It also carries the TARGETING SYSTEM: the tracker is a tool the agent activates and aims — the request carries the agent's JSON targeting config (active, plus named targets with lock-on titles, recognition notes, colors, and the track each is bound to), and the pass returns the updated state or null for no change: while targeting is active the pass re-binds each target to the rectangle currently holding its thing (tracks churn; the binding is what keeps the title glued to the thing), drops targets that are gone for good, and may activate the system itself, rarely and announced, when one clear thing plainly deserves sustained tracking. Each locked target's title is drawn by the client ON the tracked thing itself — a Terminator-style lock-on plate — separate from this pass's per-rectangle label cards. It also carries the TRACKING GATE: tracking is off by default in camera mode — the request says whether the tracker is currently running, and the response may carry a tracking order ('on' / 'off' / null) switching it: the agent turns tracking on when asked to look or track something (or when it decides it needs to look) and off when the looking is done; while the gate is off there are no rectangles and no live watching, though the pass still receives its frame snapshot. At most three tracked objects are ever on screen and at most three targeting targets — the agent tracks only what it has a reason to track. Ephemeral — nothing is saved.",
    request: z.object({
      // Downscaled full-frame JPEG snapshot, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
      // Tracked rectangles in a 0-1000 relative coordinate grid
      // (x, y = top-left corner; w, h = size).
      tracks: z
        .array(
          z.object({
            id: z.number().int().positive(),
            // The rectangle's on-screen display number (1, 2, 3… in
            // the order the rectangles appear) — the number the user
            // sees on it and uses in commands.
            num: z.number().int().positive().optional(),
            // What the on-device object detector recognizes the
            // thing in this rectangle as ("car", "dog"), when it
            // knows — a hint for aiming the targeting system,
            // absent for rectangles only the edge fallback found.
            label: z.string().min(1).max(40).optional(),
            x: z.number().min(0).max(1000),
            y: z.number().min(0).max(1000),
            w: z.number().min(0).max(1000),
            h: z.number().min(0).max(1000),
          }),
        )
        // The cap at the request boundary: at most MAX_TARGETS
        // rectangles exist (the tracker enforces it), so a pass
        // is never even shown a fourth.
        .max(MAX_TARGETS),
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state: a marker in view (attached), none
      // in view after having one (frozen), or none seen yet.
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
      // The camera's state — above all whether the feed is
      // HIDDEN (mirror mode): the audit pass keeps watching and
      // offering exactly the same either way, but in mirror mode
      // the user cannot see the picture it is judging, so the
      // pass is told, and its narration and offers are written
      // for someone who sees only the canvas and the offer card.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above). While it is active, this pass maintains
      // it: re-binding each target to the rectangle that holds
      // its thing now.
      targeting: targetingState.optional(),
      // The tracking gate's current state: false means the
      // tracker is not running (its default in camera mode) and
      // the agent is not watching; the response may carry a
      // tracking order switching it (see trackingOrder above).
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
    }),
    response: analyzeResponse,
    async handler(ctx, args): Promise<z.infer<typeof analyzeResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const validIds = new Set(args.tracks.map((t) => t.id));
      const trackList =
        args.tracks.length > 0
          ? args.tracks
              .map(
                (t) =>
                  `#${t.id}${t.num != null ? ` (rectangle ${t.num} on screen)` : ""}: x=${Math.round(t.x)}, y=${Math.round(t.y)}, w=${Math.round(t.w)}, h=${Math.round(t.h)}${t.label ? ` — recognized as "${t.label}" by the on-device object detector` : ""}`,
              )
              .join("\n")
          : "(no tracked rectangles right now)";
      const result = await ctx.inference.complete(
        [
          "The attached image is a full frame from a live camera feed. An on-screen tracker is following rectangles over things in the frame; their positions are given in a 0-1000 coordinate grid (x, y = top-left corner; w, h = size):",
          trackList,
          "Numbering: the user sees the rectangles numbered on screen 1, 2, 3… in the order they appeared — the 'rectangle N on screen' in each line above is that number, and it is the number the user means when they say 'rectangle two'. If your narration mentions a rectangle, call it 'rectangle N' by its on-screen number — never by its #id; the #id is only for the trackId and focusTrackId fields.",
          ...facingLines(args.facing),
          ...(args.cameraState?.feedHidden
            ? [
                "FEED-HIDDEN AUTHORING — MIRROR MODE: the camera feed is HIDDEN from the user's screen right now. The camera keeps running and you receive the frame exactly as usual, but the user sees only the canvas on a blank stage — no camera picture, no tracking rectangles (the setup for a phone mirrored to a TV or projector, where showing the feed would mirror it into itself). Your watching job is UNCHANGED: judge the frame exactly as you would with the feed visible, and when a scenario is clearly underway, offer its next step exactly the same way — a dumbbell in hand or a workout underway calls for workout videos or a rep counter, something simmering on the stove calls for a cooking timer. The offer card appears on their blank stage with Put it up / No thanks, and the app announces the offer OUT LOUD in your voice — what you saw (the scenario) and what you are offering (the tool) — because the user may be watching the big screen, not reading the card. So write the scenario plainly and concretely: it will be spoken. And write the narration for someone who cannot see the picture: name what is happening, never refer to the feed, the rectangles, or anything 'on screen' as if they could see it.",
              ]
            : []),
          ...(args.facing === "user"
            ? [
                "In selfie mode, when a rectangle holds the user's own face, label it 'You' (or 'Your face'), not 'Person' or 'Man' — and write the narration the same way ('You're holding a coffee mug'), since the person on screen is the user.",
              ]
            : []),
          "Write a narration: one short sentence, present tense, plain language, describing what is in the scene right now.",
          "For each tracked rectangle whose contents you can recognize, return its trackId, a short label (2-4 words) naming the main thing inside it, a one-line note about it, and a relevance rating: how much this rectangle matters in the scene right now. Rate 'high' for the main subject or anything moving, changing, or unusual; 'medium' for clear secondary objects; 'low' for background clutter, duplicates, or barely-there fragments. When a rectangle holds a specifically recognizable item — a car model, a branded product, a named device — use that specific name as the label (e.g. 'Toyota Camry', 'Nike Air Force 1') rather than a generic one ('sedan', 'shoe'); use the generic name only when the specific one is not genuinely readable. Skip any rectangle you cannot identify — do not guess. If none are recognizable, return an empty labels list.",
          "Also pick focusTrackId: the trackId of the single most relevant rectangle — the one worth watching or zooming into. Use null when no rectangle is recognizable.",
          ...guides.line("pass-analyze-frame", "ins-next-step"),
          ...guides.line("pass-analyze-frame", "ins-charter"),
          ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-analyze-frame"),
          ...targetingLines(args.targeting, guides, "pass-analyze-frame"),
          "In this auditing mode you cannot build anything yourself — the `offer` field is your only way to act on a scenario, and the app turns an accepted offer into a build order. Return offer=null unless a scenario is clearly underway right now.",
          ...gridContextLines(args.worldObjects, args.gridState, guides, "pass-analyze-frame"),
          "For the grid: in this auditing mode there is no user instruction, so return the worldObjects list unchanged unless a spot in the room clearly matters — something fell, the main subject sits somewhere worth pinning — in which case ONE 'point' at that spot (estimate its place on the paper's grid from where the thing sits relative to the marker) is welcome. Never remove the user's objects here, and never touch icons.",
          ...guides.extras("pass-analyze-frame", ["ins-next-step", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", "ins-grid"]),
        ].join("\n"),
        {
          schema: z.object({
            narration: z.string().min(1).max(400),
            focusTrackId: z.number().int().nullable(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            labels: z
              .array(
                z.object({
                  trackId: z.number().int(),
                  label: z.string().min(1).max(60),
                  note: z.string().min(1).max(200),
                  relevance: z.enum(["high", "medium", "low"]),
                }),
              )
              // One label per rectangle, and there are never
              // more than MAX_TARGETS rectangles.
              .max(MAX_TARGETS),
            worldObjects: z.array(drawResultWorldObject).max(12),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "frame.jpg",
              caption: "Full frame from the live camera feed",
            },
          ],
          timeout_secs: 60,
        },
      );
      // Never trust a returned id that wasn't in the submitted list.
      return {
        narration: result.narration,
        focusTrackId:
          result.focusTrackId != null && validIds.has(result.focusTrackId)
            ? result.focusTrackId
            : null,
        offer: result.offer ?? null,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: the full updated
        // config when the agent re-bound, dropped, or activated
        // targets — bindings validated against the submitted
        // tracks — or null when it left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        labels: result.labels.filter((l) => validIds.has(l.trackId)),
        worldObjects: cleanWorldObjects(result.worldObjects),
      };
    },
  }),

  analyzeSection: defineAction({
    description:
      "Analyzes one recorded SECTION of the live feed — the section mode of the Live AI loop, switched on by the toggle in the camera chip's menu (the original single-frame mode is analyzeFrame). Instead of one snapshot, the client captures the feed for a stretch of seconds (10 by default, 15 at most, set by the user's timer in the app menu beside the chat box), samples stills in order across the section, captures one final still at the section's very end, measures the section's sound on the device, and sends all of it — with the LAST FRAME named outright (which still it is and the second it was taken at) and the tracked rectangles snapshotted in that same moment, so their positions are positions in the last frame: the frame the live feed continues from, and the one an overlay built from this reading would land on. The action returns what HAPPENED across the section — what moved, entered, left, or changed — as the narration, plus the same per-rectangle labels, focus, next-step offer, tracking-gate order, and targeting maintenance as a frame pass, so the client applies it through the exact same path. The sound arrives as MEASUREMENTS only (per-second loudness and the low/mid/high pitch split the device's meter read): the agent never hears the section and there is no transcript — it may say when sound happened and how loud it was and line that up with what the stills show, and must never claim to know what a sound was. Ephemeral — nothing is saved.",
    request: z.object({
      // Stills sampled in order across the recorded section:
      // the frame itself (JPEG base64) plus how far into the
      // section it was taken, in seconds.
      frames: z
        .array(
          z.object({
            dataBase64: z.string().min(100).max(4_000_000),
            mimeType: z.string(),
            atSec: z.number().min(0).max(15),
          }),
        )
        .min(2)
        .max(5),
      // The section's length in seconds — the user's timer in
      // the app menu beside the chat box: 10 by default, 15 at
      // most.
      sectionSecs: z.number().int().min(3).max(15),
      // The section's LAST FRAME, named outright: which of the
      // stills it is (0-based index into `frames` — the client
      // captures it at the section's very end and appends it
      // last) and how far into the section it was taken, in
      // seconds. The tracks below were snapshotted in the same
      // moment, so their positions are positions IN this frame
      // — the frame the live feed continues from, and the one
      // an overlay built from this reading would land on.
      // Optional so an older client still reads; when absent
      // the handler falls back to the final still by position.
      lastFrame: z
        .object({
          atSec: z.number().min(0).max(15),
          stillIndex: z.number().int().min(0).max(4),
        })
        .optional(),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
      // Tracked rectangles in a 0-1000 relative coordinate grid
      // (x, y = top-left corner; w, h = size), snapshotted at
      // the section's end — their positions in the section's
      // last frame (see lastFrame above).
      tracks: z
        .array(
          z.object({
            id: z.number().int().positive(),
            // The rectangle's on-screen display number (1, 2, 3…
            // in the order the rectangles appear) — the number
            // the user sees on it and uses in commands.
            num: z.number().int().positive().optional(),
            // What the on-device object detector recognizes the
            // thing in this rectangle as ("car", "dog"), when it
            // knows — a hint for aiming the targeting system,
            // absent for rectangles only the edge fallback found.
            label: z.string().min(1).max(40).optional(),
            x: z.number().min(0).max(1000),
            y: z.number().min(0).max(1000),
            w: z.number().min(0).max(1000),
            h: z.number().min(0).max(1000),
          }),
        )
        // The cap at the request boundary: at most MAX_TARGETS
        // rectangles exist (the tracker enforces it), so a pass
        // is never even shown a fourth.
        .max(MAX_TARGETS),
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state: a marker in view (attached), none
      // in view after having one (frozen), or none seen yet.
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
      // The camera's state — above all whether the feed is
      // HIDDEN (mirror mode): the section pass keeps watching
      // exactly the same either way, but in mirror mode the user
      // cannot see the picture it is judging, so the pass is
      // told, and its narration and offers are written for
      // someone who sees only the canvas and the offer card.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above). While it is active, this pass maintains
      // it: re-binding each target to the rectangle that holds
      // its thing now.
      targeting: targetingState.optional(),
      // The tracking gate's current state: false means the
      // tracker is not running (its default in camera mode) and
      // the agent is not watching; the response may carry a
      // tracking order switching it (see trackingOrder above).
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
      // The section's sound, MEASURED on the device — never
      // heard by the agent: per-second loudness (RMS 0..1, one
      // entry per second of the section) and the share of the
      // section's sound energy in the low / mid / high pitch
      // bands. Absent when no sound could be measured (no
      // microphone permission, or the picked video's sound was
      // not reachable).
      audio: z
        .object({
          perSecond: z.array(z.number().min(0).max(1)).max(15),
          lowShare: z.number().min(0).max(1),
          midShare: z.number().min(0).max(1),
          highShare: z.number().min(0).max(1),
        })
        .optional(),
    }),
    response: analyzeResponse,
    async handler(ctx, args): Promise<z.infer<typeof analyzeResponse>> {
      const guides = await loadGuides(ctx);
      for (const f of args.frames) {
        if (f.mimeType !== "image/jpeg" && f.mimeType !== "image/png") {
          throw new Error("The section stills must be JPEG or PNG.");
        }
      }
      const validIds = new Set(args.tracks.map((t) => t.id));
      // The section's last frame, resolved: the client names it
      // outright (lastFrame); fall back to the final still by
      // position when an older client didn't. stillIndex is
      // 0-based in the request; the prompt and captions speak
      // in 1-based still numbers, like the stills themselves.
      const lastStillIndex = Math.min(
        args.lastFrame?.stillIndex ?? args.frames.length - 1,
        args.frames.length - 1,
      );
      const lastFrameAtSec =
        args.frames[lastStillIndex]?.atSec ??
        args.lastFrame?.atSec ??
        args.sectionSecs;
      const lastFrameLines = [
        `THE LAST FRAME: still ${lastStillIndex + 1} of ${args.frames.length}, taken at ${lastFrameAtSec.toFixed(1)} seconds into the ${args.sectionSecs}-second section, is the section's LAST FRAME — the final moment of the recording. The live feed continues from exactly this frame, and the rectangle positions listed below were measured in this frame, not in any earlier still.`,
        "OVERLAYS ANCHOR TO THE LAST FRAME: if you offer a next step that the app will build as an overlay, or you describe where something is so a later pass can place a piece on it, judge placement by the LAST FRAME's layout — where things are as the section ended. Earlier stills are history: a thing that sat center-frame in still 1 but has moved to the left edge by the last frame is AT the left edge for anything placed now. Never anchor an overlay, a focus pick, or a label to where something was in an earlier still when the last frame shows it somewhere else.",
      ];
      const trackList =
        args.tracks.length > 0
          ? args.tracks
              .map(
                (t) =>
                  `#${t.id}${t.num != null ? ` (rectangle ${t.num} on screen)` : ""}: x=${Math.round(t.x)}, y=${Math.round(t.y)}, w=${Math.round(t.w)}, h=${Math.round(t.h)}${t.label ? ` — recognized as "${t.label}" by the on-device object detector` : ""}`,
              )
              .join("\n")
          : "(no tracked rectangles right now)";
      // The sound block: the device's meter readings turned
      // into plain words. Loudness words from the RMS scale the
      // client measures on (0 = silence, 1 = clipping).
      const levelWord = (rms: number): string =>
        rms < 0.02
          ? "near silent"
          : rms < 0.06
            ? "quiet"
            : rms < 0.15
              ? "moderate"
              : rms < 0.3
                ? "loud"
                : "very loud";
      const audioLines: string[] = [];
      if (args.audio && args.audio.perSecond.length > 0) {
        const per = args.audio.perSecond;
        const peak = Math.max(...per);
        const peakSec = per.indexOf(peak) + 1;
        const quietSecs = per.filter((v) => v < 0.02).length;
        const quietPct = Math.round((quietSecs / per.length) * 100);
        const bands: Array<[string, number]> = [
          ["low-pitched (rumbles, hums, engines)", args.audio.lowShare],
          ["mid-pitched (where voices and most everyday sounds sit)", args.audio.midShare],
          ["high-pitched (hiss, beeps, clatter)", args.audio.highShare],
        ];
        const dominant = bands.reduce((a, b) => (b[1] > a[1] ? b : a));
        audioLines.push(
          `SOUND — MEASURED ON THE DEVICE, NOT HEARD BY YOU: a loudness meter read this section's sound. Per-second loudness, second 1 to ${per.length}: ${per.map((v) => v.toFixed(2)).join(", ")}. Overall the sound was ${levelWord(peak)} at its loudest (around second ${peakSec}); ${quietPct}% of the section was near silent. What sound energy there was sat mostly in the ${dominant[0]} band.`,
          "SOUND HONESTY: you did NOT hear this section and there is no transcript — these numbers are all you know about its sound. You may say WHEN sound happened and how loud it was, and line that up with what the stills show at that moment ('the loud moment around second 7 matches the door swinging shut in the later stills'). NEVER claim to know what a sound WAS — no speech content, no 'someone said', no naming a sound's source — unless a still plainly shows that source at that moment. If the sound adds nothing the stills don't already say, don't mention it.",
        );
      } else {
        audioLines.push(
          "SOUND: no sound measurements came with this section (no microphone available to the app, or the video's sound could not be measured) — judge the section by the stills alone and do not mention sound at all.",
        );
      }
      const result = await ctx.inference.complete(
        [
          `The attached images are stills sampled in order across ONE recorded section of a live feed, ${args.sectionSecs} seconds long — still 1 is near the section's start, and the final still is the section's LAST FRAME, taken at its very end. You are reading a SPAN of time, not a single moment: what happened across the section is the story. An on-screen tracker is following rectangles over things in the feed; their positions in the LAST FRAME, in a 0-1000 coordinate grid (x, y = top-left corner; w, h = size):`,
          trackList,
          ...lastFrameLines,
          "Numbering: the user sees the rectangles numbered on screen 1, 2, 3… in the order they appeared — the 'rectangle N on screen' in each line above is that number, and it is the number the user means when they say 'rectangle two'. If your narration mentions a rectangle, call it 'rectangle N' by its on-screen number — never by its #id; the #id is only for the trackId and focusTrackId fields.",
          ...facingLines(args.facing),
          ...(args.cameraState?.feedHidden
            ? [
                "FEED-HIDDEN AUTHORING — MIRROR MODE: the camera feed is HIDDEN from the user's screen right now. The camera keeps running and you receive the section's stills exactly as usual, but the user sees only the canvas on a blank stage — no camera picture, no tracking rectangles (the setup for a phone mirrored to a TV or projector). Your watching job is UNCHANGED: judge the section exactly as you would with the feed visible, and when a scenario is clearly underway, offer its next step exactly the same way. The offer card appears on their blank stage and the app announces the offer OUT LOUD — so write the scenario plainly and concretely, and write the narration for someone who cannot see the picture: name what happened, never refer to the feed, the rectangles, or anything 'on screen' as if they could see it.",
              ]
            : []),
          ...(args.facing === "user"
            ? [
                "In selfie mode, when a rectangle holds the user's own face, label it 'You' (or 'Your face'), not 'Person' or 'Man' — and write the narration the same way ('You picked up a coffee mug'), since the person on screen is the user.",
              ]
            : []),
          ...audioLines,
          "Write a narration: one or two short sentences, plain language, describing what HAPPENED across this section — what moved, what entered or left the scene, what changed between the first still and the last. When the measured sound lines up with something the stills show, fold that in ('…and something clattered loudly around second 7, as the pan went down'). If nothing changed across the section, say the scene held still — do not invent motion.",
          "For each tracked rectangle whose contents you can recognize in the stills (judge by the LAST FRAME above all — the positions above are where the rectangles are in that frame), return its trackId, a short label (2-4 words) naming the main thing inside it, a one-line note about it, and a relevance rating: how much this rectangle matters in the scene right now. Rate 'high' for the main subject or anything moving, changing, or unusual; 'medium' for clear secondary objects; 'low' for background clutter, duplicates, or barely-there fragments. When a rectangle holds a specifically recognizable item — a car model, a branded product, a named device — use that specific name as the label (e.g. 'Toyota Camry', 'Nike Air Force 1') rather than a generic one ('sedan', 'shoe'); use the generic name only when the specific one is not genuinely readable. Skip any rectangle you cannot identify — do not guess. If none are recognizable, return an empty labels list.",
          "Also pick focusTrackId: the trackId of the single most relevant rectangle — the one worth watching or zooming into. Use null when no rectangle is recognizable.",
          ...guides.line("pass-analyze-section", "ins-next-step"),
          ...guides.line("pass-analyze-section", "ins-charter"),
          ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-analyze-section"),
          ...targetingLines(args.targeting, guides, "pass-analyze-section"),
          "In this auditing mode you cannot build anything yourself — the `offer` field is your only way to act on a scenario, and the app turns an accepted offer into a build order. Return offer=null unless a scenario is clearly underway right now.",
          ...gridContextLines(args.worldObjects, args.gridState, guides, "pass-analyze-section"),
          "For the grid: in this auditing mode there is no user instruction, so return the worldObjects list unchanged unless a spot in the room clearly matters — something fell during the section, the main subject sits somewhere worth pinning — in which case ONE 'point' at that spot (estimate its place on the paper's grid from where the thing sits relative to the marker) is welcome. Never remove the user's objects here, and never touch icons.",
          ...guides.extras("pass-analyze-section", ["ins-next-step", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", "ins-grid"]),
        ].join("\n"),
        {
          schema: z.object({
            narration: z.string().min(1).max(400),
            focusTrackId: z.number().int().nullable(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            labels: z
              .array(
                z.object({
                  trackId: z.number().int(),
                  label: z.string().min(1).max(60),
                  note: z.string().min(1).max(200),
                  relevance: z.enum(["high", "medium", "low"]),
                }),
              )
              // One label per rectangle, and there are never
              // more than MAX_TARGETS rectangles.
              .max(MAX_TARGETS),
            worldObjects: z.array(drawResultWorldObject).max(12),
          }),
          images: args.frames.map((f, i) => ({
            dataBase64: f.dataBase64,
            mimeType:
              f.mimeType === "image/png"
                ? ("image/png" as const)
                : ("image/jpeg" as const),
            filename: `section-still-${i + 1}.jpg`,
            caption:
              i === lastStillIndex
                ? `Still ${i + 1} of ${args.frames.length} from the recorded section — about ${Math.round(f.atSec)} seconds into the ${args.sectionSecs}-second section — THIS IS THE LAST FRAME: the section's final moment, the frame the live feed continues from and the one an overlay would land on`
                : `Still ${i + 1} of ${args.frames.length} from the recorded section — about ${Math.round(f.atSec)} seconds into the ${args.sectionSecs}-second section`,
          })),
          timeout_secs: 90,
        },
      );
      // Never trust a returned id that wasn't in the submitted list.
      return {
        narration: result.narration,
        focusTrackId:
          result.focusTrackId != null && validIds.has(result.focusTrackId)
            ? result.focusTrackId
            : null,
        offer: result.offer ?? null,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: the full updated
        // config when the agent re-bound, dropped, or activated
        // targets — bindings validated against the submitted
        // tracks — or null when it left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        labels: result.labels.filter((l) => validIds.has(l.trackId)),
        worldObjects: cleanWorldObjects(result.worldObjects),
      };
    },
  }),

  identifyItem: defineAction({
    description:
      "Identifies the specific item inside one tracked rectangle's crop (car model, branded product) when it is genuinely recognizable, and grounds a typical price range, facts, and links in a real web search. Falls back to basic info about the crop when the item is not specifically identifiable. Ephemeral — nothing is saved.",
    request: z.object({
      // JPEG/PNG crop of the tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
    }),
    response: itemInfoResponse,
    async handler(ctx, args): Promise<z.infer<typeof itemInfoResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The region image must be a JPEG or PNG.");
      }
      // Step 1: can vision name the SPECIFIC item? A car model, a
      // branded product, a named device — only when the identity is
      // genuinely readable or unmistakable. Otherwise this stays a
      // basic description, and no price or link is attached.
      const idResult = await ctx.inference.complete(
        [
          "The attached image is a crop from a live camera feed, taken from inside a rectangle the user is tracking.",
          "Decide whether the main thing in the crop is a SPECIFICALLY recognizable item: a particular car make and model, a branded product with a name or product line, a named device or appliance model — something a person could search for and buy, with an identity more specific than its category.",
          "Set identified=true only when that specific identity is genuinely readable or unmistakable in the image (badges, logos, distinctive model design). A plain unbranded shirt, a generic sedan with no readable badge, or a blurry shape is NOT identified — do not guess a brand or model.",
          "name: when identified, the specific name (e.g. 'Toyota Camry', 'Nike Air Force 1', 'KitchenAid stand mixer'); when not, a plain 2-4 word label for what it is (e.g. 'Red t-shirt', 'Parked sedan').",
          "category: one of vehicle, clothing, electronics, appliance, furniture, footwear, tool, other.",
          "detail: one or two short sentences, plain language — what it is, and when identified, the visible specifics that pin the identity down (trim, color, logo, generation cues). When not identified, just describe what is visible.",
          "searchQuery: when identified, a short web search phrase for finding this item's price and listings (the specific name plus a word like 'price' or 'for sale'); empty string when not identified.",
          ...guides.extras("pass-identify", []),
        ].join("\n"),
        {
          schema: z.object({
            identified: z.boolean(),
            name: z.string().min(1).max(80),
            category: z.enum([
              "vehicle",
              "clothing",
              "electronics",
              "appliance",
              "furniture",
              "footwear",
              "tool",
              "other",
            ]),
            detail: z.string().min(1).max(300),
            searchQuery: z.string().max(120),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "item-crop.jpg",
              caption: "Crop of the tracked rectangle to identify",
            },
          ],
          timeout_secs: 60,
        },
      );

      const base = {
        identified: idResult.identified,
        name: idResult.name,
        category: idResult.category,
        detail: idResult.detail,
      };
      if (!idResult.identified || !idResult.searchQuery.trim()) {
        // Not specifically recognizable: basic info only. The live
        // labels and narration already cover this layer; no price or
        // link is invented for a generic thing.
        return { ...base, priceRange: null, facts: [], links: [] };
      }

      // Step 2: a real web search for this item's price and listings.
      // Everything shown from here on is grounded in these results;
      // the link URLs are copied from them verbatim.
      let results: {
        title: string;
        url: string;
        source: string;
        snippet: string;
      }[] = [];
      try {
        const search = await ctx.tool.web_search(idResult.searchQuery, {
          timeout_secs: 30,
        });
        results = search.content.results
          .filter(
            (r) => r.url != null && r.url.startsWith("http"),
          )
          .slice(0, 8)
          .map((r) => ({
            title: r.title,
            url: r.url as string,
            source: r.source ?? "",
            snippet: (r.snippet ?? "").slice(0, 300),
          }));
      } catch {
        // Search unavailable: the identification still stands on its
        // own, just without price or links.
        results = [];
      }
      if (results.length === 0) {
        return { ...base, priceRange: null, facts: [], links: [] };
      }

      // Step 3: extract the typical price range and a few facts from
      // the result snippets, and pick the most useful result indices
      // to link. The model returns indices only; URLs are attached
      // server-side from the actual results, never from the model.
      const listing = results
        .map(
          (r, i) =>
            `[${i}] ${r.title} (${r.source || "web"})\n${r.snippet}`,
        )
        .join("\n\n");
      const extracted = await ctx.inference.complete(
        [
          `A camera app identified the item in view as "${idResult.name}". Below are web search results about it, numbered from 0.`,
          listing,
          "From these results ONLY — nothing you know from elsewhere:",
          "priceRange: the typical price range for this item as the results state or clearly imply it, written short (e.g. '$24,000–$32,000', 'around $60–$90'). For a car, prefer the typical asking-price range across the results. If the results state no usable price, return null — never invent one.",
          "facts: up to 3 short facts about the item that the results actually state (key specs, what it is known for, years made). Skip anything the results do not say.",
          "linkIndices: the indices of up to 2 results most useful to someone who wants prices or listings for this exact item (listing pages, price guides, retailer pages). Prefer dedicated pages about this item over homepages or unrelated roundups.",
        ].join("\n"),
        {
          schema: z.object({
            priceRange: z.string().max(120).nullable(),
            facts: z.array(z.string().min(1).max(160)).max(3),
            linkIndices: z
              .array(z.number().int().min(0).max(7))
              .max(2),
          }),
          timeout_secs: 60,
        },
      );
      const seenIdx = new Set<number>();
      const links = extracted.linkIndices
        .filter((i) => {
          if (seenIdx.has(i) || i >= results.length) return false;
          seenIdx.add(i);
          return true;
        })
        .map((i) => {
          const r = results[i] as (typeof results)[number];
          return { title: r.title, url: r.url, source: r.source };
        });
      return {
        ...base,
        priceRange: extracted.priceRange,
        facts: extracted.facts,
        links,
      };
    },
  }),

  reactToNoticed: defineAction({
    description:
      "The avatar's reaction to a thing the camera just noticed (it entered the feed or was held up to it): reads a crop of the noticed thing, names it honestly, and returns the robot's one-line reaction for its speech bubble plus the face to wear. The client notices on-device and shows an instant local line first; this pass supplies the real name — including for things the on-device detector has no label for. Ephemeral — nothing is saved.",
    request: z.object({
      // JPEG/PNG crop of the noticed thing, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      // The on-device detector's label when it had one
      // ("cup", "person"); null when only edge detection saw
      // the thing and nobody has named it yet.
      detectorLabel: z.string().max(60).nullable(),
      // How it was noticed: it entered the feed, or it was
      // already there and got held up close.
      reason: z.enum(["entered", "held-up"]),
      // Which way the camera faces, when it is the live
      // camera: "user" is the selfie camera (the person in
      // frame is most likely the user holding something up),
      // "environment" is the rear camera.
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: reactResponse,
    async handler(ctx, args): Promise<z.infer<typeof reactResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The noticed-thing image must be a JPEG or PNG.");
      }
      const result = await ctx.inference.complete(
        [
          "You are the Interface Robot — the little hovering robot who lives on the screen of a live camera app. The camera just noticed something: " +
            (args.reason === "held-up"
              ? "a thing that was already in view got held up close to the camera."
              : "a new thing entered the feed.") +
            " The attached image is a crop of that thing. You are reacting to it in person, out loud, the moment you spot it.",
          args.detectorLabel
            ? `The on-device detector thinks it is a "${args.detectorLabel.replace(/_/g, " ")}" — trust the crop over the detector when they disagree, and name it more specifically than the detector did when the crop honestly allows (a coffee mug, not just a cup).`
            : "The on-device detector has no name for this thing — naming it from the crop is your job.",
          args.facing === "user"
            ? "This is the selfie camera: the person in frame is most likely the user, probably holding the thing up to show you. Talk to them like it."
            : args.facing === "environment"
              ? "This is the rear camera: you are looking at what the user is looking at."
              : "You do not know which way the camera faces.",
          "name: what the main thing in the crop is, in a few plain words (\"hex nut\", \"coffee mug\", \"house keys\", \"a person\"). Be specific only as far as the crop honestly shows: a size, material, brand, or model only when it is actually readable or unmistakable in the image — a hex nut is a hex nut, not an \"M10 stainless nut\" because that sounds impressive. If the crop is too blurry, cropped, or ambiguous to name, set name to null rather than guessing.",
          "line: your reaction, ONE short sentence the way you'd say it out loud (it goes in your speech bubble and may be spoken). It must name the thing when name is set. Your personality: a slightly rude little gangster with good intentions — teasing, a bit of swagger, roast as the joke and warmth underneath; polite and bland is boring, mean is not you. Keep it G-rated. Examples of the register (write your own, fitted to the thing): \"A hex nut? What are we building, boss — or did the furniture finally give up?\" / \"Okay, a coffee mug. Fuel first, genius later, I respect it.\" / \"Keys! Try not to lose those, genius.\" When name is null, the line admits you can't make it out and asks for a better look, still in character.",
          "face: the face you wear while saying it — curious while you're still sizing it up, excited or happy for a fun find, silly for a joke landing, proud for something impressive, calm for something ordinary.",
          ...guides.extras("pass-react", []),
        ].join("\n"),
        {
          schema: reactResponse,
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "noticed-thing.jpg",
              caption: "Crop of the thing the camera just noticed",
            },
          ],
          timeout_secs: 45,
        },
      );
      return result;
    },
  }),

  listHistory: defineAction({
    description: "Lists past questions asked about tracked regions, newest first.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(30),
    }),
    response: historyResponse,
    async handler(ctx, args): Promise<z.infer<typeof historyResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.regionQuestions)
        .orderBy(desc(schema.regionQuestions.id))
        .limit(args.limit);
      const entries = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          question: row.question,
          answer: row.answer,
          label: row.label,
          imageUrl: row.imageBlobKey
            ? await ctx.blobs.getUrl(row.imageBlobKey)
            : null,
          createdAt: row.createdAt.toISOString(),
        })),
      );
      return { entries };
    },
  }),

  deleteHistoryEntry: defineAction({
    description: "Deletes one saved region question from the history.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ imageBlobKey: schema.regionQuestions.imageBlobKey })
        .from(schema.regionQuestions)
        .where(eq(schema.regionQuestions.id, args.id))
        .limit(1);
      const row = rows[0];
      if (row?.imageBlobKey) {
        try {
          await ctx.blobs.delete(row.imageBlobKey);
        } catch {
          // Blob cleanup is best-effort; the row delete still proceeds.
        }
      }
      await db
        .delete(schema.regionQuestions)
        .where(eq(schema.regionQuestions.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  saveCapture: defineAction({
    description:
      "Saves a still captured from a tracked rectangle of the live feed: labels it with vision inference, stores the image as a blob, and records it in the captures list.",
    request: z.object({
      // JPEG/PNG still of the tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The captured image must be a JPEG or PNG.");
      }
      const result = await ctx.inference.complete(
        [
          "The attached image is a still captured from inside a rectangle the user was tracking on a live camera feed. The user asked to capture and save it.",
          "Give a short label (2-4 words) naming the main thing in the image, and a one-sentence note describing what was captured, plain language.",
          "If the image is too blurry or empty to identify anything, say so honestly in the note and use the label 'Unclear capture'.",
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            note: z.string().min(1).max(400),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "capture.jpg",
              caption: "Still captured from a tracked rectangle",
            },
          ],
          timeout_secs: 60,
        },
      );

      const db = ctx.db<typeof schema>();
      const blobKey = `captures/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that capture. Try again.");
      }

      const inserted = await db
        .insert(schema.captures)
        .values({
          label: result.label,
          note: result.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that capture. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: result.label,
        note: result.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  saveProofCapture: defineAction({
    description:
      "Saves the chain's proof photo — the one camera still snapped the moment a chained timer finished — into the captures storage under the note it proves, with no vision labeling pass so the note-and-proof notification is never held up waiting on it.",
    request: z.object({
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The proof photo must be a JPEG or PNG.");
      }
      const db = ctx.db<typeof schema>();
      const blobKey = `captures/proof-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that proof photo. Try again.");
      }
      const inserted = await db
        .insert(schema.captures)
        .values({
          label: args.label,
          note: args.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that proof photo. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: args.label,
        note: args.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  saveLookCapture: defineAction({
    description:
      "Saves the still the robot snapped on a look — the picture it took without showing the feed, whether the user asked it to look or it got curious on its own — into captures storage, with no vision-labeling pass (the look pass itself reads the still and reacts). The returned id is how a window embeds the photograph by reference (<img data-look-photo=\"id\">), so the picture rides in the window's slots and survives docking and reopening.",
    request: z.object({
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The look photo must be a JPEG or PNG.");
      }
      const db = ctx.db<typeof schema>();
      const blobKey = `captures/look-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that look photo. Try again.");
      }
      const inserted = await db
        .insert(schema.captures)
        .values({
          label: args.label,
          note: args.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that look photo. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: args.label,
        note: args.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  updateCaptureLabel: defineAction({
    description:
      "Renames one saved capture after the fact — the look pass lands knowing what the still actually shows, so the client writes the robot's own naming of the scene back onto the look photo it saved before the pass, instead of leaving the generic label it was stored under.",
    request: z.object({
      id: z.number().int().positive(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.captures)
        .set({
          label: args.label,
          ...(args.note ? { note: args.note } : {}),
        })
        .where(eq(schema.captures.id, args.id))
        .returning({ id: schema.captures.id });
      if (updated.length === 0) {
        throw new Error("That capture isn't saved anymore.");
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listCaptures: defineAction({
    description:
      "Lists saved stills, newest first: captures from tracked rectangles, chain proof photos, and the pictures the robot took on its looks.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: captureListResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureListResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captures)
        .orderBy(desc(schema.captures.id))
        .limit(args.limit);
      const entries = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          label: row.label,
          note: row.note,
          imageUrl: row.imageBlobKey
            ? await ctx.blobs.getUrl(row.imageBlobKey)
            : null,
          createdAt: row.createdAt.toISOString(),
        })),
      );
      return { entries };
    },
  }),

  deleteCapture: defineAction({
    description: "Deletes one saved capture and its stored image.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ imageBlobKey: schema.captures.imageBlobKey })
        .from(schema.captures)
        .where(eq(schema.captures.id, args.id))
        .limit(1);
      const row = rows[0];
      if (row?.imageBlobKey) {
        try {
          await ctx.blobs.delete(row.imageBlobKey);
        } catch {
          // Blob cleanup is best-effort; the row delete still proceeds.
        }
      }
      await db.delete(schema.captures).where(eq(schema.captures.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
};
