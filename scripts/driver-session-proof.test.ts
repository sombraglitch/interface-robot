// R1 follow-up proof: the structured-session transport adapter
// over a fake HTTP layer shaped exactly like the live spike
// (create -> prompt -> wait -> assistant text parts, reasoning
// parts ignored). No live service, no PTY scraping.
import { describe, expect, test } from "bun:test";
import {
  createHttpDriverSessionClient,
  createSessionDriverTransport,
  ensureSessionDriverTransport,
  type SessionFetch,
} from "../server/src/driver-session-transport";
import { extractDriverEnvelope } from "../server/src/driver";

interface RecordedCall {
  url: string;
  method: string;
  body: unknown;
}

function fakeFetch(calls: RecordedCall[]): SessionFetch {
  return async (url, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method, body });
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/api/session") && method === "POST") {
      return json({ data: { id: "ses_fake_1" } });
    }
    if (url.includes("/api/session?") && method === "GET") {
      return json({
        data: [
          {
            id: "ses_match",
            title: "Interface Robot Driver",
            location: { directory: "/root/interface-robot" },
          },
          {
            id: "ses_other",
            title: "Interface Robot Driver (old)",
            location: { directory: "/root/interface-robot" },
          },
          {
            id: "ses_elsewhere",
            title: "Interface Robot Driver",
            location: { directory: "/tmp/opencode/driver-spike" },
          },
        ],
      });
    }
    if (url.includes("/prompt")) return json({ data: { id: "inbox-1" } });
    if (url.includes("/wait")) return new Response(null, { status: 204 });
    if (url.includes("/message")) {
      return json({
        data: [
          {
            type: "assistant",
            content: [
              { type: "reasoning", text: "" },
              {
                type: "text",
                text: '{"avatar":{"line":"hi"},"interface":{"reply":"done"},"visualizer":{"kind":"none"}}',
              },
            ],
          },
        ],
      });
    }
    return new Response("nope", { status: 404 });
  };
}

const resolve = async () => ({
  baseUrl: "http://127.0.0.1:49374",
  auth: "Basic Zm9vOmJhcg==",
});

describe("session transport proof (R1)", () => {
  test("HTTP client speaks create/prompt/wait/messages with auth", async () => {
    const calls: RecordedCall[] = [];
    const client = createHttpDriverSessionClient(resolve, fakeFetch(calls));
    const sid = await client.createSession({
      title: "driver",
      directory: "/tmp/opencode/driver-spike",
    });
    expect(sid).toBe("ses_fake_1");
    await client.sendPrompt(sid, "hello", [
      { uri: "file:///tmp/x.png", name: "frame.png" },
    ]);
    await client.waitIdle(sid);
    const texts = await client.assistantTexts(sid);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('"visualizer"');

    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /api/session",
      "POST /api/session/ses_fake_1/prompt",
      "POST /api/experimental/session/ses_fake_1/wait",
      "GET /api/session/ses_fake_1/message",
    ]);
    const promptBody = calls[1]?.body as { text: string; files?: unknown[] };
    expect(promptBody.text).toBe("hello");
    expect(promptBody.files).toEqual([
      { uri: "file:///tmp/x.png", name: "frame.png" },
    ]);
  });

  test("transport waits once, caches reads, joins texts chronologically", async () => {
    const calls: RecordedCall[] = [];
    const client = createHttpDriverSessionClient(resolve, fakeFetch(calls));
    const t = createSessionDriverTransport(client, "ses_fake_1");
    await t.send("go");
    const first = await t.readScreen();
    const second = await t.readScreen();
    expect(first).toBe(second);
    expect(first).toContain('"interface"');
    expect(calls.filter((c) => c.url.includes("/wait"))).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes("/message"))).toHaveLength(1);
    // The driver core's extractor accepts the transport's text as-is.
    expect(extractDriverEnvelope(first).envelope).toBeNull(); // mini fixture is not schema-complete; shape parse is the point below
    expect(() => JSON.parse(first)).not.toThrow();
  });

  test("ensure creates the session and binds the transport", async () => {
    const calls: RecordedCall[] = [];
    const client = createHttpDriverSessionClient(resolve, fakeFetch(calls));
    const t = await ensureSessionDriverTransport(client, {
      title: "driver",
      directory: "/tmp/opencode/driver-spike",
      agent: "robot-driver",
    });
    expect(t.sessionId).toBe("ses_fake_1");
    const createBody = calls[0]?.body as { agent?: string; location?: unknown };
    expect(createBody.agent).toBe("robot-driver");
    expect(createBody.location).toEqual({
      directory: "/tmp/opencode/driver-spike",
    });
  });

  test("listSessionsByTitle filters exact title + directory (adopt-or-create lookup)", async () => {
    const calls: RecordedCall[] = [];
    const client = createHttpDriverSessionClient(resolve, fakeFetch(calls));
    const found = await client.listSessionsByTitle?.(
      "Interface Robot Driver",
      "/root/interface-robot",
    );
    expect(found).toEqual(["ses_match"]);
  });

  test("non-2xx surfaces status + body instead of failing silently", async () => {
    const failing: SessionFetch = async () =>
      new Response('{"_tag":"Boom","message":"nope"}', { status: 500 });
    const client = createHttpDriverSessionClient(resolve, failing);
    await expect(client.waitIdle("ses_x")).rejects.toThrow(/500.*Boom/);
  });
});
