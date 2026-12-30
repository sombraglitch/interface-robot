// Web Push foundation tests:
//  - subscription endpoint allowlist / key validation / payload + action rules
//  - storage upsert/prune/cap through a throwaway libsql DB
//  - OpenCode watcher SSE parsing, approval/done/failed mapping, own-pass
//    filter, dedupe, and single-owner lease
//  - action surface (getPushPublicKey/subscribe/unsubscribe/notify/approval
//    proxy) against a mock OpenCode HTTP server
//  - service worker + approval surface source pins (navigation-only, no
//    auto-approve)

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as schema from "../server/src/schema";
import {
  getPushPublicKey,
  isAllowedPushEndpoint,
  MAX_PUSH_SUBSCRIPTIONS,
  notifyPush,
  removePushSubscription,
  upsertPushSubscription,
  validatePushPayload,
  validatePushSubscription,
  vapidConfig,
} from "../server/src/push";
import {
  acquireWatcherLease,
  createOpenCodeWatcher,
  isActiveSlotForWatcher,
  isInterfaceRobotPassTitle,
  parseSseDataBlocks,
  planOpenCodeNotification,
  WATCHER_LEASE_FILE,
} from "../server/src/opencode-watcher";
import { writeActiveSlot } from "../server/src/slots";
import type { Ctx } from "../server/src/sdk-shim";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/web-push-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FCM = "https://fcm.googleapis.com/fcm/send/test-endpoint-123";
const MOZ =
  "https://updates.push.services.mozilla.com/wpush/v2/test-endpoint-456";
const P256DH = "A".repeat(87);
const AUTH = "B".repeat(22);

function freePort(): number {
  const s = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  return dir;
}

async function waitFor(fn: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(25);
  }
  return fn();
}

test("endpoint allowlist + subscription validation", () => {
  for (const ok of [
    FCM,
    MOZ,
    "https://web.push.apple.com/abc",
    "https://abc.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) {
    expect(isAllowedPushEndpoint(ok), ok).toBe(true);
  }
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/x",
    "https://evil.example.com/push",
    "https://127.0.0.1/push",
    "https://user:pass@localhost/x",
    "javascript:alert(1)",
    "",
    null,
  ]) {
    expect(isAllowedPushEndpoint(bad), String(bad)).toBe(false);
  }
  const clean = validatePushSubscription({
    endpoint: FCM,
    keys: { p256dh: P256DH, auth: AUTH },
    label: "  my phone  ",
  });
  expect(clean).toEqual({
    endpoint: FCM,
    expirationTime: null,
    p256dh: P256DH,
    auth: AUTH,
    label: "my phone",
  });
  expect(() =>
    validatePushSubscription({
      endpoint: "https://evil.example.com/x",
      keys: { p256dh: P256DH, auth: AUTH },
    }),
  ).toThrow(/supported push service/);
  expect(() =>
    validatePushSubscription({
      endpoint: FCM,
      keys: { p256dh: "short", auth: AUTH },
    }),
  ).toThrow(/p256dh/);
  expect(() =>
    validatePushSubscription({
      endpoint: FCM,
      keys: { p256dh: P256DH, auth: "short" },
    }),
  ).toThrow(/auth/);
});

test("payload categories, deep links, action allowlist (no approve/deny actions)", () => {
  for (const category of [
    "opencode.approval",
    "opencode.done",
    "opencode.failed",
  ] as const) {
    const p = validatePushPayload({ category });
    expect(p.category).toBe(category);
    expect(p.deepLink.startsWith("/")).toBe(true);
    expect(p.title.length).toBeGreaterThan(0);
    expect(p.body.length).toBeGreaterThan(0);
  }
  const approval = validatePushPayload({
    category: "opencode.approval",
    title: "T".repeat(200),
    body: "B".repeat(600),
    deepLink: "/?approval=per_1&session=ses_1",
    actions: [{ action: "open", title: "Review" }],
    data: { requestID: "per_1", sessionID: "ses_1" },
  });
  expect(approval.title.length).toBe(80);
  expect(approval.body.length).toBe(240);
  expect(approval.tag).toBe("ir:opencode.approval:per_1");

  for (const badLink of [
    "https://evil.example.com/",
    "//evil.example.com/",
    "javascript:alert(1)",
    "/ok\nnext",
  ]) {
    expect(
      () =>
        validatePushPayload({
          category: "opencode.approval",
          deepLink: badLink,
        }),
      badLink,
    ).toThrow(/deepLink/);
  }
  for (const action of ["approve", "allow", "deny", "reject", "always", "once"]) {
    expect(
      () =>
        validatePushPayload({
          category: "opencode.approval",
          actions: [{ action, title: "X" }],
        }),
      action,
    ).toThrow(/cannot approve or deny/);
  }
  expect(() =>
    validatePushPayload({
      category: "opencode.approval",
      actions: [
        { action: "a", title: "A" },
        { action: "b", title: "B" },
        { action: "c", title: "C" },
      ],
    }),
  ).toThrow(/at most 2/);
  expect(() =>
    validatePushPayload({ category: "not.a.category" as never }),
  ).toThrow(/Unknown push category/);
});

test("VAPID config is read from env and missing config is honest", () => {
  expect(vapidConfig({})).toBeNull();
  expect(getPushPublicKey({})).toBeNull();
  expect(
    vapidConfig({
      VAPID_PUBLIC_KEY: "pub",
      VAPID_PRIVATE_KEY: "priv",
      VAPID_SUBJECT: "mailto:x@y",
    }),
  ).toEqual({ publicKey: "pub", privateKey: "priv", subject: "mailto:x@y" });
  expect(
    getPushPublicKey({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" }),
  ).toBe("pub");
});

test("subscription storage: upsert/update/cap/remove + notify prune and payload", async () => {
  const dir = await tempDir();
  const dbPath = join(dir, "app.db");
  const client = createClient({ url: `file:${dbPath}` });
  const db = drizzle(client, { schema });
  try {
    await migrate(db, { migrationsFolder: join(repoRoot, "drizzle") });
    const ctx = {
      db: () => db,
      invalidateQueries: () => {},
    } as unknown as Ctx;

    const id1 = await upsertPushSubscription(ctx, {
      endpoint: FCM,
      keys: { p256dh: P256DH, auth: AUTH },
      label: "phone",
    });
    expect(id1).toBe(1);
    // Upsert by endpoint updates the same row.
    const id1b = await upsertPushSubscription(ctx, {
      endpoint: FCM,
      keys: { p256dh: "C".repeat(87), auth: AUTH },
      label: "phone-2",
    });
    expect(id1b).toBe(1);
    const id2 = await upsertPushSubscription(ctx, {
      endpoint: MOZ,
      keys: { p256dh: P256DH, auth: AUTH },
    });
    expect(id2).toBe(2);

    // Fake sender: FCM prunes (410), Mozilla delivers.
    const sentPayloads: unknown[] = [];
    const result = await notifyPush(
      ctx,
      {
        category: "opencode.approval",
        deepLink: "/?approval=per_1&session=ses_1",
        data: { requestID: "per_1", sessionID: "ses_1" },
      },
      {
        sender: async (sub, payload) => {
          sentPayloads.push({ endpoint: sub.endpoint, payload });
          return {
            statusCode: sub.endpoint === FCM ? 410 : 201,
          };
        },
      },
    );
    expect(result).toEqual({ sent: 1, failed: 0, pruned: 1 });
    expect(sentPayloads.length).toBe(2);
    expect((sentPayloads[1] as any).payload.category).toBe(
      "opencode.approval",
    );
    expect((sentPayloads[1] as any).payload.deepLink).toBe(
      "/?approval=per_1&session=ses_1",
    );
    // FCM was pruned; Mozilla stays.
    expect(await upsertPushSubscription(ctx, { endpoint: MOZ, keys: { p256dh: P256DH, auth: AUTH } })).toBe(id2);

    // A failure count + a sender-thrown 404 prune.
    const result2 = await notifyPush(
      ctx,
      { category: "opencode.done" },
      {
        sender: async () => {
          throw Object.assign(new Error("gone"), { statusCode: 404 });
        },
      },
    );
    expect(result2.pruned).toBe(1);

    // Cap: MAX_PUSH_SUBSCRIPTIONS rows (the previous notify pruned all rows).
    for (let i = 1; i <= MAX_PUSH_SUBSCRIPTIONS; i++) {
      await upsertPushSubscription(ctx, {
        endpoint: `https://fcm.googleapis.com/fcm/send/endpoint-${i}`,
        keys: { p256dh: P256DH, auth: AUTH },
      });
    }
    await expect(
      upsertPushSubscription(ctx, {
        endpoint: "https://fcm.googleapis.com/fcm/send/one-too-many",
        keys: { p256dh: P256DH, auth: AUTH },
      }),
    ).rejects.toThrow(/subscription limit/);

    // Remove one.
    await removePushSubscription(ctx, "https://fcm.googleapis.com/fcm/send/endpoint-1");
  } finally {
    client.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("SSE parser + OpenCode event planner", () => {
  const parsed = parseSseDataBlocks(
    'data: {"type":"server.connected"}\n\n: heartbeat\n\ndata: {"type":"permission.asked","data":{"id":"per_1","sessionID":"ses_1","action":"shell","resources":["ls -la"]}}\n\ndata: {"partial":',
  );
  expect(parsed.events.length).toBe(2);
  expect(parsed.rest).toBe('data: {"partial":');

  const ask = planOpenCodeNotification({
    type: "permission.asked",
    data: {
      id: "per_1",
      sessionID: "ses_1",
      action: "shell",
      resources: ["ls -la", "pwd"],
    },
  });
  expect(ask).toMatchObject({
    category: "opencode.approval",
    title: "OpenCode needs approval",
    body: "shell: ls -la, pwd",
    deepLink: "/?approval=per_1&session=ses_1",
    actions: [{ action: "open", title: "Review" }],
  });
  expect(
    planOpenCodeNotification({
      type: "session.execution.succeeded",
      data: { sessionID: "ses_1" },
    })?.category,
  ).toBe("opencode.done");
  expect(
    planOpenCodeNotification({
      type: "session.idle",
      data: { sessionID: "ses_1" },
    })?.category,
  ).toBe("opencode.done");
  expect(
    planOpenCodeNotification({
      type: "session.execution.failed",
      data: { sessionID: "ses_1", error: { message: "boom" } },
    }),
  ).toMatchObject({
    category: "opencode.failed",
    body: "boom",
    deepLink: "/",
  });
  expect(planOpenCodeNotification({ type: "server.connected" })).toBeNull();
  expect(isInterfaceRobotPassTitle("interface-robot-pass")).toBe(true);
  expect(isInterfaceRobotPassTitle("  INTERFACE-ROBOT-PASS ")).toBe(true);
  expect(isInterfaceRobotPassTitle("Real task")).toBe(false);
});

test("watcher follows SSE, reconciles, dedupes, and filters interface-robot-pass", async () => {
  const dir = await tempDir();
  const titles: Record<string, string> = {
    ses_real: "Real coding task",
    ses_robot: "interface-robot-pass",
  };
  let authHeader = "";
  const mock = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const url = new URL(req.url);
      authHeader = req.headers.get("authorization") ?? "";
      if (url.pathname === "/api/permission/request") {
        return Response.json({ location: { directory: "/tmp" }, data: [] });
      }
      if (url.pathname.startsWith("/api/session/")) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        return Response.json({ data: { id, title: titles[id] ?? "" } });
      }
      if (url.pathname === "/api/event") {
        const enc = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              enc.encode(
                'data: {"type":"permission.asked","data":{"id":"per_real","sessionID":"ses_real","action":"shell","resources":["ls"]}}\n\n',
              ),
            );
            controller.enqueue(
              enc.encode(
                'data: {"type":"permission.asked","data":{"id":"per_robot","sessionID":"ses_robot","action":"shell","resources":["x"]}}\n\n',
              ),
            );
            controller.enqueue(
              enc.encode(
                'data: {"type":"session.execution.succeeded","data":{"sessionID":"ses_real"}}\n\n',
              ),
            );
            controller.enqueue(
              enc.encode(
                'data: {"type":"session.idle","data":{"sessionID":"ses_real"}}\n\n',
              ),
            );
            controller.enqueue(
              enc.encode(
                'data: {"type":"session.idle","data":{"sessionID":"ses_robot"}}\n\n',
              ),
            );
          },
        });
        return new Response(stream, {
          headers: { "content-type": "text/event-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  const received: any[] = [];
  const watcher = createOpenCodeWatcher({
    env: {
      ...process.env,
      SUPERVISOR_DIR: join(dir, "run"),
      BRAIN_URL: `http://127.0.0.1:${mock.port}`,
      BRAIN_TOKEN: "test-token",
    },
    notify: async (input) => {
      received.push(input);
    },
    leaseRetryMs: 25,
    log: () => {},
  });
  try {
    watcher.start();
    const ok = await waitFor(
      () =>
        received.some((x) => x.category === "opencode.approval") &&
        received.some((x) => x.category === "opencode.done"),
      4000,
    );
    expect(ok).toBe(true);
    const categories = received.map((x) => `${x.category}:${x.data?.requestID ?? x.data?.sessionID}`);
    expect(categories).toContain("opencode.approval:per_real");
    expect(categories).toContain("opencode.done:ses_real");
    expect(categories.some((x: string) => x.includes("per_robot"))).toBe(false);
    expect(categories.some((x: string) => x.includes("ses_robot"))).toBe(false);
    // dedupe: succeeded + idle in the same session sent only one done
    expect(
      received.filter((x) => x.category === "opencode.done").length,
    ).toBe(1);
    expect(authHeader).toBe(
      "Basic " + Buffer.from("opencode:test-token").toString("base64"),
    );
  } finally {
    watcher.stop();
    mock.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("active-slot ownership + single watcher lease", async () => {
  const dir = await tempDir();
  try {
    await mkdir(join(dir, "green"), { recursive: true });
    await mkdir(join(dir, "blue"), { recursive: true });
    await writeActiveSlot("green", dir);
    expect(
      isActiveSlotForWatcher({ SUPERVISOR_DIR: join(dir, "green") }),
    ).toBe(true);
    expect(
      isActiveSlotForWatcher({ SUPERVISOR_DIR: join(dir, "blue") }),
    ).toBe(false);
    expect(isActiveSlotForWatcher({ SUPERVISOR_DIR: dir })).toBe(true);

    const first = acquireWatcherLease(dir);
    expect(first).not.toBeNull();
    expect(acquireWatcherLease(dir)).toBeNull();
    first!.release();
    const third = acquireWatcherLease(dir);
    expect(third).not.toBeNull();
    third!.release();
    // Lock file lives at the slots root, not a slot dir.
    expect(
      await Bun.file(join(dir, WATCHER_LEASE_FILE)).exists(),
    ).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("action surface integrates with a mock OpenCode server and temp DB", async () => {
  const dir = await tempDir();
  for (const sub of ["blobs", "cartridges", "run"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  const seenAuth: string[] = [];
  const seenReplies: Array<{ path: string; body: unknown }> = [];
  const mock = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      seenAuth.push(req.headers.get("authorization") ?? "");
      if (url.pathname === "/api/permission/request") {
        return Response.json({
          location: { directory: "/tmp" },
          data: [
            {
              id: "per_1",
              sessionID: "ses_1",
              action: "shell",
              resources: ["echo hi"],
              message: "run this?",
            },
          ],
        });
      }
      if (
        url.pathname === "/api/session/ses_1/permission/per_1/reply" &&
        req.method === "POST"
      ) {
        seenReplies.push({ path: url.pathname, body: await req.json() });
        return new Response(null, { status: 204 });
      }
      if (url.pathname.startsWith("/api/session/")) {
        return Response.json({ data: { id: "ses_1", title: "Real task" } });
      }
      if (url.pathname === "/api/event") {
        return new Response(": heartbeat\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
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
      BRAIN_URL: `http://127.0.0.1:${mock.port}`,
      BRAIN_TOKEN: "test-token",
      LLM_PROVIDER: "",
      IR_STUB_AGENT: "",
      VAPID_PUBLIC_KEY: "test-public-key",
      VAPID_PRIVATE_KEY: "test-private-key",
      VAPID_SUBJECT: "mailto:test@localhost",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const post = async (action: string, args: unknown) => {
    const res = await fetch(`http://127.0.0.1:${appPort}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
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

    const pub = await post("getPushPublicKey", {});
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({
      publicKey: "test-public-key",
      configured: true,
    });

    // No subscriptions yet: notify fans out to zero and does no network send.
    const emptyNotify = await post("notify", {
      category: "opencode.approval",
      deepLink: "/?approval=per_1&session=ses_1",
    });
    expect(emptyNotify.status).toBe(200);
    expect(emptyNotify.body).toEqual({
      ok: true,
      sent: 0,
      failed: 0,
      pruned: 0,
    });

    // Subscription validation errors are honest.
    const badSub = await post("subscribePush", {
      endpoint: "https://evil.example.com/x",
      keys: { p256dh: P256DH, auth: AUTH },
    });
    expect(badSub.status).toBe(500);
    expect(String(badSub.body.error)).toContain("supported push service");

    const goodSub = await post("subscribePush", {
      endpoint: FCM,
      keys: { p256dh: P256DH, auth: AUTH },
      label: "phone",
    });
    expect(goodSub.status).toBe(200);
    expect(goodSub.body).toEqual({ ok: true, id: 1 });
    const unsub = await post("unsubscribePush", { endpoint: FCM });
    expect(unsub.status).toBe(200);
    expect(unsub.body).toEqual({ ok: true });

    // Approval proxy: list + manual reply, with Basic auth server-side.
    const list = await post("listOpenCodeApprovals", {});
    expect(list.status).toBe(200);
    expect(list.body.requests).toEqual([
      {
        id: "per_1",
        sessionID: "ses_1",
        action: "shell",
        resources: ["echo hi"],
        message: "run this?",
      },
    ]);
    expect(seenAuth).toContain(
      "Basic " + Buffer.from("opencode:test-token").toString("base64"),
    );

    const reply = await post("replyOpenCodePermission", {
      sessionID: "ses_1",
      requestID: "per_1",
      decision: "once",
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ ok: true });
    expect(seenReplies).toEqual([
      {
        path: "/api/session/ses_1/permission/per_1/reply",
        body: { decision: "once", message: null },
      },
    ]);

    const rejectReply = await post("replyOpenCodePermission", {
      sessionID: "ses_1",
      requestID: "per_1",
      decision: "reject",
      message: "don't run that",
    });
    expect(rejectReply.status).toBe(200);
    expect(seenReplies[1]).toEqual({
      path: "/api/session/ses_1/permission/per_1/reply",
      body: { decision: "reject", message: "don't run that" },
    });

    const badDecision = await post("replyOpenCodePermission", {
      sessionID: "ses_1",
      requestID: "per_1",
      decision: "approve",
    });
    expect(badDecision.status).toBe(400);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    mock.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

test("service worker and approval surface source pins: navigation-only, no auto-approve", async () => {
  const sw = await readFile(join(repoRoot, "client/sw.js"), "utf8");
  expect(sw).toContain('self.addEventListener("push"');
  expect(sw).toContain('self.addEventListener("notificationclick"');
  expect(sw).toContain('self.addEventListener("pushsubscriptionchange"');
  expect(sw).toContain("self.registration.showNotification(title, options)");
  expect(sw).toContain("clients.openWindow(targetUrl)");
  expect(sw).toContain("clients.matchAll");
  expect(sw).not.toContain("replyOpenCodePermission");
  expect(sw).not.toContain("/permission/");
  expect(sw).not.toContain("decision");

  const surface = await readFile(
    join(repoRoot, "client/src/approval-surface.tsx"),
    "utf8",
  );
  expect(surface).toContain("api.listOpenCodeApprovals({})");
  expect(surface).toContain('reply(req.sessionID, req.id, "once")');
  expect(surface).toContain('reply(req.sessionID, req.id, "always")');
  expect(surface).toContain('reply(req.sessionID, req.id, "reject")');
  expect(surface).toContain("Nothing is approved automatically");
  expect(surface).toContain("every other pending permission");
  // The reply call exists only inside the manual reply handler, never an
  // effect or automatic path.
  const replyCalls = surface.match(/api\.replyOpenCodePermission\(/g) ?? [];
  expect(replyCalls.length).toBe(1);
  const replyDef = surface.indexOf("const reply = async (");
  const replyCall = surface.indexOf("api.replyOpenCodePermission(");
  const replyDefEnd = surface.indexOf("const statusText =", replyDef);
  expect(replyDef).toBeGreaterThan(-1);
  expect(replyCall).toBeGreaterThan(replyDef);
  expect(replyCall).toBeLessThan(replyDefEnd);
  expect(surface).not.toContain("useEffect(() => {\n    void reply(");

  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('case "notifications":');
  expect(app).toContain("enablePushNotifications()");
  expect(app).toContain("disablePushNotifications()");
  expect(app).toContain("OpenCodeApprovalSurface");
  expect(app).toContain("readApprovalDeepLink()");
  const actions = await readFile(join(repoRoot, "server/src/actions.ts"), "utf8");
  for (const id of [
    "getPushPublicKey",
    "subscribePush",
    "unsubscribePush",
    "notify",
    "listOpenCodeApprovals",
    "replyOpenCodePermission",
  ]) {
    expect(actions).toContain(`${id}: pushActions.${id}`);
  }
});
