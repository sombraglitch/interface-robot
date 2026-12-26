// Chat mode and voice: the plain chat page's reply pass, the
// canvas chat bar's fast lane for simple conversation, and
// speaking a reply aloud in Muse's own voice.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z } from "../sdk-shim";
import { privileged } from "../privileged";
import { introSpec } from "./avatar";
import {
  guideSetFromMap,
  loadGuides,
  robotMapForChat,
  robotMapLinesForMessage,
} from "./map";
import { cappedString, conversationLines, conversationTurn } from "./shared";

export const speechResponse = z.object({
  audioBase64: z.string(),
  mimeType: z.string(),
});

// Chat mode's reply: one plain-text answer, sized so it can also
// be read aloud whole by the speakReply action (max 1500 chars),
// plus the wiring-map channel: `showMap` opens the diagram docked
// in the chat page and `mapFocus` names the pieces (map node ids)
// the answer is about, which the client lights up and centers.
// The handler filters mapFocus to ids that exist in the stored
// map document, so the diagram only ever lights real pieces.
export const chatReplyResponse = z.object({
  reply: z.string().min(1).max(1500),
  showMap: z.boolean(),
  mapFocus: z.array(z.string().trim().min(1).max(64)).max(6),
  // The lit pieces' labels, filled in by the handler from the
  // stored map (never written by the model) so the chat can name
  // them on the reply's "Show on the map" button.
  mapFocusLabels: z.array(z.string().max(80)).max(6),
});

// What the model itself returns; the handler adds the labels.
// The reply field trims to the response cap instead of failing
// the whole chat pass on one long answer.
export const chatReplyInference = chatReplyResponse
  .omit({ mapFocusLabels: true })
  .extend({ reply: cappedString(1500, 1) });

// The fast lane's reply (see the quickReply action): a simple
// conversational message answered in ONE pass — the answer
// itself, at whatever length the agent judges the moment
// honestly needs, plus the SAME intro a show response opens
// with (introSpec above): the app performs the intro as the
// reply lands — the avatar moves and says the intro line, the
// short form of the answer — and that performance is the
// WHOLE response: no second inquiry follows it, no job, no
// closing. (Changed 2026-12-11 at the user's word: a fast-lane
// reply that arrived as audio alone, the avatar never moving,
// felt like a regression next to the show responses — so the
// simple response gets the same intro, and that's the whole
// thing.)
export const quickReplyResponse = z.object({
  answer: cappedString(6000, 1),
  intro: introSpec,
});

export const chatActions = {
  speakReply: defineAction({
    description:
      "Synthesizes reply text into spoken audio in Muse's own default voice (MP3, base64-encoded) so the app can play the reply aloud instead of using the device's speech-synthesis voice.",
    request: z.object({
      // The exact words to speak: a short answer or confirmation.
      text: z.string().trim().min(1).max(1500),
    }),
    response: speechResponse,
    privileged: [privileged.synthesizeSpeech],
    async handler(ctx, args): Promise<z.infer<typeof speechResponse>> {
      const result = await ctx.executePrivileged(privileged.synthesizeSpeech, {
        text: args.text,
      });
      return { audioBase64: result.audioBase64, mimeType: result.mimeType };
    },
  }),

  chatReply: defineAction({
    description:
      "Answers one message in the app's chat mode — a separate, plain chat page with its own instruction set, and home of the robot's wiring map. Chat mode is READ-ONLY toward the canvas: it answers questions about this app (Interface Robot) and about the Muse / Spaces platform it runs on, as one turn of a continuing conversation (the request carries this session's earlier exchanges; the client holds them and sends them per call, so the chat is fresh every session and no conversation is stored server-side). It has NO connection to the canvas side: it cannot see the camera, run commands, draw, or change anything there — when the user asks it to do something on the canvas, it says so plainly and points them to the canvas page's chat bar. What it CAN do is show itself: it reads the stored wiring-map document (map_doc — the same JSON the diagram in chat edits) and, when the talk turns to how the robot works, returns showMap with the map node ids its answer is about, so the client opens the diagram in chat and lights those pieces and their wires while the reply explains them. Ids are filtered server-side to pieces that exist in the stored map.",
    request: z.object({
      message: z
        .string()
        .transform((t) => t.trim().slice(0, 2000))
        .pipe(z.string().min(1)),
      // This session's earlier chat-mode exchanges (oldest
      // first), so follow-ups resolve against what was already
      // said. Session-only: the client holds the chat and sends
      // it per call; the server keeps nothing between calls.
      history: z.array(conversationTurn).max(8).default([]),
    }),
    response: chatReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof chatReplyResponse>> {
      // The wiring map this answer may light up: the user's stored
      // document when he has one (his edits are the truth), else
      // the extracted seed in memory. Answering writes nothing.
      const map = await robotMapForChat(ctx);
      const guides = guideSetFromMap(map);
      const reply = await ctx.inference.complete(
        [
          ...guides.line("pass-chat", "ins-chat"),
          ...guides.extras("pass-chat", ["ins-chat"]),
          ...robotMapLinesForMessage(map, args.message),
          ...conversationLines(args.history),
          `The user says: "${args.message}"`,
        ].join("\n"),
        {
          schema: chatReplyInference,
          timeout_secs: 60,
        },
      );
      // Only real pieces light up: ids the model returned that
      // are not in the stored map (or repeats) are dropped, and
      // a showMap with nothing left to light still opens the
      // diagram — the user asked to see it.
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      const mapFocus = [...new Set(reply.mapFocus)].filter((id) =>
        byId.has(id),
      );
      return {
        reply: reply.reply,
        showMap: reply.showMap,
        mapFocus,
        mapFocusLabels: mapFocus.map((id) => byId.get(id)?.label ?? id),
      };
    },
  }),

  quickReply: defineAction({
    description:
      "The fast lane for a SIMPLE conversational message in the canvas chat bar (a greeting, thanks, 'how fast can you respond', 'are you there'): ONE inference pass returns the answer — at whatever length the agent judges it honestly needs — plus the same intro performance a show response opens with (a short line, an avatar with a movement plan, a travel mode), which the app performs as the reply lands: the avatar moves and says the short answer. The intro is the whole delivery — no second inquiry, no chain, no job, no closing, no canvas work. The client routes only messages its conservative matcher recognizes as simple conversation here; anything that builds, looks, fetches, or needs real detail goes through the placement pass and its balance triage instead. Nothing is persisted; the exchange lives in the client's session transcript, whose recent turns ride along as history.",
    request: z.object({
      message: z
        .string()
        .transform((t) => t.trim().slice(0, 1000))
        .pipe(z.string().min(1)),
      // This session's earlier exchanges (oldest first), so a
      // follow-up ("and you?") still resolves. Session-only,
      // like every conversation in this app.
      history: z.array(conversationTurn).max(8).default([]),
    }),
    response: quickReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof quickReplyResponse>> {
      const guides = await loadGuides(ctx);
      const reply = await ctx.inference.complete(
        [
          "You are the agent inside a live camera app (Interface Robot), answering ONE simple conversational message from the user — a greeting, a thank-you, a quick check-in like 'how fast can you respond' or 'are you there'. This is the fast lane: one pass, answered completely, and answered IN PERSON — your reply carries the intro performance described below, so the user sees you move and hears the short answer, never a voice out of an empty screen.",
          "Write the answer in the `answer` field: warm and direct, plain language, no filler, no 'as an AI' — and AS LONG AS THE MOMENT HONESTLY NEEDS, no longer and no shorter: the length is your call, not a shape to fit. A speed check is answered straight and briefly — the fast reply is itself the demonstration. Small talk is matched lightly and stops. A question whose honest answer takes a few sentences takes them, right here. Do not announce a follow-up, do not promise to build anything, and do not pad a one-line answer into a speech.",
          ...guides.line("pass-quick", "ins-avatar"),
          ...guides.line("pass-quick", "ins-quick-intro"),
          ...guides.extras("pass-quick", ["ins-avatar", "ins-quick-intro"]),
          "You cannot see the camera or change the canvas from this lane, and this message did not ask you to — if it turns out to carry a real request anyway, answer the conversational part and invite them to ask for the thing itself ('Ask me to put it up and I will.'), without pretending you did it.",
          ...conversationLines(args.history),
          `The user says: "${args.message}"`,
        ].join("\n"),
        {
          schema: quickReplyResponse,
          timeout_secs: 60,
        },
      );
      return reply;
    },
  }),
};
