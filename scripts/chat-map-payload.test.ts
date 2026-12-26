// Chat-mode wiring-map payload discovery: ordinary chat gets the compact
// index (ids/labels/kinds) only; full node details, edges, and lighting
// instructions load only for questions about how the app works or that name a
// piece/category. Also verifies showMap/mapFocus lighting still works live.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { buildSeedMap } from "../server/src/robotMapSeed";
import {
  robotMapCompactLines,
  robotMapDetailsRelevant,
  robotMapLines,
  robotMapLinesForMessage,
  robotMapSchema,
} from "../server/src/actions/map";

const repoRoot = join(import.meta.dir, "..");
const seedMap = robotMapSchema.parse(buildSeedMap());

test("ordinary chat gets the compact index, with ids/labels/kinds but no details or edges", () => {
  for (const msg of [
    "hello",
    "What's the weather in Paris?",
    "Tell me a joke",
    "Can you help me write an email?",
    "thanks!",
  ]) {
    expect(robotMapDetailsRelevant(msg, seedMap)).toBe(false);
  }
  const compact = robotMapCompactLines(seedMap).join("\n");
  expect(compact).toContain("YOUR WIRING MAP — compact index only");
  expect(compact).toContain("ins-slot | Slot guide | instruction");
  expect(compact).toContain("pass-place | placeOverlay | pass");
  expect(compact).toContain("store-chips | chip_arrangement | storage");
  expect(compact).toContain("tool-timer | Timer | tool");
  expect(compact).not.toContain("The UI Manager's chip and floating-piece arrangement");
  expect(compact).not.toContain("DELEGATED OVERLAY BUILDS");
  expect(compact).not.toContain("ins-slot -> pass-place");
  expect(compact).toContain("keep showMap false and mapFocus empty");
  expect(compact.length).toBeLessThan(4_000);
});

test("questions about the robot, a piece, or a category get the full map payload and lighting rules", () => {
  for (const msg of [
    "How do you work?",
    "What is Interface Robot?",
    "What is the menu arrangement?",
    "Explain the preview shell",
    "What are the brain passes?",
    "What connects ins-menu to pass-place?",
    "Show me the map",
    "What is in storage?",
    "What does slot guide do?",
    "What is the terminal?",
    "What can this app do?",
  ]) {
    expect(robotMapDetailsRelevant(msg, seedMap)).toBe(true);
  }
  const full = robotMapLinesForMessage(seedMap, "How do you work?").join("\n");
  const expected = robotMapLines(seedMap).join("\n");
  expect(full).toBe(expected);
  expect(full).toContain("LIGHTING THE MAP: set showMap true and mapFocus");
  expect(full).toContain("ins-slot -> pass-place");
  expect(full).toContain("The UI Manager's chip and floating-piece arrangement");
  expect(full.length).toBeGreaterThan(20_000);
  expect(full.length - robotMapCompactLines(seedMap).join("\n").length).toBeGreaterThan(
    18_000,
  );
});

test("chatReply uses the message-aware map payload and preserves showMap/mapFocus filtering", async () => {
  const dir = await mkdtemp("/tmp/opencode/chat-map-payload-");
  for (const sub of ["blobs", "cartridges", "run"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  let lastPrompt = "";
  const mock = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const body = (await req.json()) as {
        messages?: Array<{ content?: unknown }>;
      };
      const content = body?.messages?.[1]?.content;
      const parts = Array.isArray(content)
        ? (content as Array<{ type?: string; text?: string }>)
        : [];
      lastPrompt =
        parts.find((p) => p?.type === "text")?.text ??
        (typeof content === "string" ? content : "");
      const ordinary = lastPrompt.includes("What is the weather in Paris?");
      const reply = ordinary
        ? { reply: "It is sunny.", showMap: false, mapFocus: [] }
        : {
            reply: "I work through passes.",
            showMap: true,
            mapFocus: ["ins-menu", "not-a-real-node"],
          };
      return Response.json({
        choices: [{ message: { content: JSON.stringify(reply) } }],
      });
    },
  });

  const freePort = () => {
    const s = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("ok"),
    });
    const p = s.port;
    s.stop(true);
    return p;
  };
  const appPort = freePort();
  const sidecarPort = freePort();
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(appPort),
      SIDECAR_PORT: String(sidecarPort),
      SUPERVISOR_DIR: join(dir, "run"),
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
      IR_STUB_AGENT: "",
      LLM_PROVIDER: "",
      LLM_API_KEY: "test-key",
      LLM_BASE_URL: `http://127.0.0.1:${mock.port}/v1`,
      LLM_MODEL: "test-model",
      LLM_FALLBACK_MODELS: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${appPort}/health`)).ok;
      } catch {}
      if (!up) await sleep(100);
    }
    expect(up).toBe(true);

    const call = async (message: string) => {
      lastPrompt = "";
      const res = await fetch(`http://127.0.0.1:${appPort}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "chatReply",
          args: { message, history: [] },
        }),
      });
      return {
        status: res.status,
        body: (await res.json()) as {
          reply?: string;
          showMap?: boolean;
          mapFocus?: string[];
          mapFocusLabels?: string[];
          error?: string;
        },
        prompt: lastPrompt,
      };
    };

    // Ordinary chat: compact index only, no details/edges, no map popup.
    const ordinary = await call("What is the weather in Paris?");
    expect(ordinary.status).toBe(200);
    expect(ordinary.body.showMap).toBe(false);
    expect(ordinary.body.mapFocus).toEqual([]);
    expect(ordinary.prompt).toContain("YOUR WIRING MAP — compact index only");
    expect(ordinary.prompt).toContain("pass-place | placeOverlay | pass");
    expect(ordinary.prompt).not.toContain(
      "The UI Manager's chip and floating-piece arrangement",
    );
    expect(ordinary.prompt).not.toContain("ins-slot -> pass-place");
    expect(ordinary.prompt.length).toBeLessThan(20_000);

    // About how it works: full payload, lighting instructions, and real
    // ids lit while bogus ids are filtered out by the handler.
    const workings = await call("How do you work?");
    expect(workings.status).toBe(200);
    expect(workings.body.showMap).toBe(true);
    expect(workings.body.mapFocus).toEqual(["ins-menu"]);
    expect(workings.body.mapFocusLabels).toEqual(["Menu arrangement"]);
    expect(workings.prompt).toContain(
      "LIGHTING THE MAP: set showMap true and mapFocus",
    );
    expect(workings.prompt).toContain("ins-slot -> pass-place");
    expect(workings.prompt).toContain(
      "The UI Manager's chip and floating-piece arrangement",
    );
    expect(workings.prompt.length).toBeGreaterThan(30_000);

    // Naming a piece also retrieves full details.
    const named = await call("What is the preview shell?");
    expect(named.prompt).toContain(
      "The shared terminal/chat/camera preview cards beside the orb",
    );
    expect(named.prompt).toContain("ins-slot -> pass-place");
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    mock.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
