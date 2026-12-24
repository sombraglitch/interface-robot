// useChat — the chat page (the app's second page) as one
// hook. Extracted verbatim from App() (2026-12-14 cleanup,
// second hooks slice, after useDock): the two-pages switch,
// the chat page's session-only conversation, the wiring map
// docked in it (open / expanded / lit pieces), its auto-voice
// toggle, and the read-only chatReply send path are the
// sections App() used to hold inline, moved without behavior
// change. The chat page is read-only toward the canvas and
// fresh every session, so the hook needs nothing from the
// rest of App() — no deps. App() calls it where the
// two-pages section sat (the movable-chips section that
// followed, shared by the dock / camera / chat chips, stays
// in App() and reads `page` / `pageRootRef` from here; it
// holds no effects, so effect order is unchanged) and
// destructures the returned names under their original
// identifiers. The chat page's render and the chat chip's
// render stay in App.tsx, like the dock's did.
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "./api";
import { withAskTimeout } from "./app-shared";
import { emitObservation } from "./observation-feed";
import { primeVoice, speakVoice, stopVoice } from "./voice";

export function useChat() {
  // ---- Two pages: canvas and chat ----
  // The app is two separate pages and a chip switches between
  // them. The canvas page is the original app, exactly as it
  // was — stage, deck, chat bar, nothing changed to make room
  // for the chat page. The chat page is a whole new page that
  // renders over it (the canvas page stays mounted underneath,
  // camera and all, so switching back lands exactly where the
  // user left it): a plain, scrollable chat with its own
  // instruction set (the chatReply action), read-only toward
  // the canvas — it answers questions about the app and the
  // platform and has no connection to the canvas side yet.
  // What it holds is the robot's wiring map (robotmap.tsx),
  // built into chat 2026-12-12 after first shipping as its own
  // Space: ask how the robot works and the reply opens the
  // diagram docked over the conversation, lighting the pieces
  // the answer is about. Its history is
  // session-only state below: never persisted, so every
  // session starts fresh and nothing builds up. Plain
  // component state; switching pages touches nothing else.
  const [page, setPage] = useState<"canvas" | "chat">("canvas");
  // The chat page's root element — the bounds the chat chip
  // drags within while the chat page is up (on the canvas page
  // the chip drags within the stage, like the other chips).
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  // ---- Chat page state ----
  // The chat page's own conversation: exchanges in the same
  // shape as the canvas transcript, but a separate list that
  // lives only in this session's component state — nothing is
  // written to the database, to history, or to storage, so the
  // chat starts empty every session and never builds up. Its
  // memory works like the canvas conversation memory: the
  // answered exchanges ride along with each new message.
  type PageChatEntry = {
    id: number;
    question: string;
    status: "pending" | "answered" | "failed";
    answer?: string;
    error?: string;
    // The wiring-map channel: when the answer lit pieces on the
    // diagram, the entry keeps their ids + labels so its
    // "Show on the map" button can re-light exactly those.
    showMap?: boolean;
    mapFocus?: string[];
    mapFocusLabels?: string[];
  };
  // The wiring map docked in the chat page: open or not,
  // expanded over the messages or sharing the page with them,
  // and the pieces the latest answer lit (nonce bumps per
  // lighting so the same pieces can be re-centered).
  const [chatMapOpen, setChatMapOpen] = useState(false);
  const [chatMapExpanded, setChatMapExpanded] = useState(false);
  const [chatMapFocus, setChatMapFocus] = useState<{
    ids: string[];
    nonce: number;
  }>({ ids: [], nonce: 0 });
  const lightChatMap = useCallback((ids: string[]) => {
    setChatMapFocus((f) => ({ ids, nonce: f.nonce + 1 }));
    setChatMapOpen(true);
  }, []);
  const [pageChat, setPageChat] = useState<PageChatEntry[]>([]);
  const [pageChatInput, setPageChatInput] = useState("");
  const [pageChatError, setPageChatError] = useState<string | null>(
    null,
  );
  const pageChatSeqRef = useRef(0);
  const pageChatBusyRef = useRef(false);
  const pageChatScrollRef = useRef<HTMLDivElement | null>(null);
  // Automatic audio responses for the chat page: its own
  // toggle, separate from the canvas Voice toggle. On, every
  // reply is spoken aloud in Muse's default voice (the same
  // speakReply voice slot the canvas uses) as it lands, along
  // with the text; off, replies are text only. Off by default —
  // the toggle sits in the chat page's header. Session-only.
  const [chatAudioOn, setChatAudioOnState] = useState(false);
  const chatAudioOnRef = useRef(false);
  const setChatAudio = useCallback((on: boolean) => {
    chatAudioOnRef.current = on;
    setChatAudioOnState(on);
    if (on) {
      // Prime from inside this tap, like the canvas Voice
      // toggle, so the first reply is allowed to play.
      primeVoice();
    } else {
      stopVoice();
    }
  }, []);

  // Keep the newest exchange in view as the chat page's
  // messages land.
  useEffect(() => {
    const el = pageChatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [pageChat, page, chatMapOpen, chatMapExpanded]);

  const settlePageChatEntry = (
    id: number,
    patch: Partial<PageChatEntry>,
  ) => {
    setPageChat((log) =>
      log.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    );
  };

  const chatReplyMutation = useMutation({
    mutationFn: async (vars: {
      message: string;
      entryId: number;
      history: { question: string; answer: string }[];
    }) =>
      withAskTimeout(
        api.chatReply({ message: vars.message, history: vars.history }),
      ),
    onSuccess: (data, vars) => {
      settlePageChatEntry(vars.entryId, {
        status: "answered",
        answer: data.reply,
        error: undefined,
        showMap: data.showMap,
        mapFocus: data.mapFocus,
        mapFocusLabels: data.mapFocusLabels,
      });
      // The answer is about the robot's workings: the diagram
      // opens over the conversation and lights its pieces as
      // the reply lands (the text stays readable below it).
      if (data.showMap) lightChatMap(data.mapFocus);
      // The automatic audio response: spoken in Muse's
      // default voice along with the text, when the chat
      // page's toggle is on.
      if (chatAudioOnRef.current) speakVoice(data.reply);
    },
    onError: (e, vars) => {
      const message =
        e instanceof Error ? e.message : "Something went wrong. Try again.";
      settlePageChatEntry(vars.entryId, { status: "failed", error: message });
    },
    onSettled: () => {
      pageChatBusyRef.current = false;
    },
  });

  /** Send one chat-page message (or resend one for a retry).
   *  Returns true when the send started. A send while a reply
   *  is still coming is refused with a line under the input,
   *  never silently dropped, and the form keeps its text. */
  const sendPageChat = (raw: string, retryEntryId?: number): boolean => {
    const text = raw.trim();
    if (!text) {
      setPageChatError("Type a message first.");
      return false;
    }
    if (pageChatBusyRef.current) {
      setPageChatError(
        "Still answering the last one — give it a second, then send that again.",
      );
      return false;
    }
    setPageChatError(null);
    // Asking for the map by name opens it right away — the
    // deterministic half — while the reply (which lights the
    // pieces it means) is still coming.
    if (/\b(map|diagram|wiring)\b/i.test(text)) setChatMapOpen(true);
    pageChatBusyRef.current = true;
    // The session's answered exchanges so far are the memory
    // this reply builds on (the retried entry excluded — its
    // answer is being replaced).
    const history = pageChat
      .filter(
        (e) => e.status === "answered" && !!e.answer && e.id !== retryEntryId,
      )
      .slice(-8)
      .map((e) => ({ question: e.question, answer: e.answer ?? "" }));
    let entryId: number;
    if (retryEntryId != null) {
      entryId = retryEntryId;
      settlePageChatEntry(entryId, {
        status: "pending",
        error: undefined,
      });
    } else {
      pageChatSeqRef.current += 1;
      entryId = pageChatSeqRef.current;
      setPageChat((log) => [
        ...log,
        { id: entryId, question: text, status: "pending" as const },
      ]);
    }
    // The avatar only observes that the Robot was asked; the text is
    // never routed to it as a prompt.
    emitObservation(
      "user_message_sent",
      `the user sent the Robot a chat message (${text.slice(0, 80)})`,
    );
    chatReplyMutation.mutate({ message: text, entryId, history });
    return true;
  };

  /** The chat chip's tap: switch pages. Any voice still
   *  playing stops — each page speaks for itself. */
  const togglePage = useCallback(() => {
    stopVoice();
    setPage((p) => (p === "chat" ? "canvas" : "chat"));
  }, []);

  /** Directed page switches (the chat command seam): same voice-stop
   *  rule as the chip tap, but to a named page. */
  const showChatPage = useCallback(() => {
    stopVoice();
    setPage("chat");
  }, []);
  const showCanvasPage = useCallback(() => {
    stopVoice();
    setPage("canvas");
  }, []);

  return {
    page,
    pageRootRef,
    chatMapOpen,
    setChatMapOpen,
    chatMapExpanded,
    setChatMapExpanded,
    chatMapFocus,
    lightChatMap,
    pageChat,
    pageChatInput,
    setPageChatInput,
    pageChatError,
    setPageChatError,
    pageChatScrollRef,
    chatAudioOn,
    chatAudioOnRef,
    setChatAudio,
    chatReplyMutation,
    sendPageChat,
    togglePage,
    showChatPage,
    showCanvasPage,
  };
}
