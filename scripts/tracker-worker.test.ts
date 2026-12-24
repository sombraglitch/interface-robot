// Tracker worker client resilience: a wedged frame times out instead
// of hanging its loop forever, a crashed worker respawns when it had
// been delivering, and an instantly-dead worker (unloadable script)
// is not respawned in a hot loop — requests reject fast instead.

import { expect, test } from "bun:test";
import { TrackerWorkerClient } from "../client/src/tracker-worker-client";

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  sent: Array<{ id: number }> = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(msg: { id: number }): void {
    this.sent.push(msg);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(data: unknown): void {
    this.onmessage?.({ data });
  }
  fail(message = "boom"): void {
    this.onerror?.({ message });
  }
}

function freshClient(timeoutMs = 30): {
  client: TrackerWorkerClient;
  errors: string[];
} {
  FakeWorker.instances.length = 0;
  (globalThis as { Worker: unknown }).Worker = FakeWorker;
  const errors: string[] = [];
  const client = new TrackerWorkerClient({
    onStatus: () => {},
    onError: (m) => errors.push(m),
    timeoutMs,
  });
  return { client, errors };
}

function bitmap(): ImageBitmap & { closed: boolean } {
  const b = {
    closed: false,
    close() {
      b.closed = true;
    },
  };
  return b as unknown as ImageBitmap & { closed: boolean };
}

const objectsReq = () => ({
  bitmap: bitmap(),
  w: 10,
  h: 10,
  threshold: 0.5,
  detectorIntervalMs: 200,
  fresh: true,
});

test("a frame that never answers times out; the next frame still works", async () => {
  const { client } = freshClient(30);
  const worker = FakeWorker.instances[0]!;
  const first = client.objects(objectsReq());
  expect(worker.sent).toHaveLength(1);
  await expect(first).rejects.toThrow("timed out");
  // A late reply for the timed-out frame is ignored, not fatal.
  worker.emit({ kind: "objects", id: worker.sent[0]!.id, boxes: [] });
  const second = client.objects(objectsReq());
  expect(worker.sent).toHaveLength(2);
  worker.emit({ kind: "objects", id: worker.sent[1]!.id, boxes: [] });
  await expect(second).resolves.toMatchObject({ boxes: [] });
  client.dispose();
});

test("a worker that delivered then dies is respawned and serves again", async () => {
  const { client, errors } = freshClient(1000);
  const first = FakeWorker.instances[0]!;
  const p1 = client.objects(objectsReq());
  first.emit({ kind: "objects", id: first.sent[0]!.id, boxes: [] });
  await expect(p1).resolves.toBeDefined();

  first.fail("kaboom");
  expect(errors).toEqual(["kaboom"]);
  expect(first.terminated).toBe(true);
  expect(FakeWorker.instances).toHaveLength(2);

  const second = FakeWorker.instances[1]!;
  const p2 = client.objects(objectsReq());
  expect(second.sent).toHaveLength(1);
  second.emit({ kind: "objects", id: second.sent[0]!.id, boxes: [] });
  await expect(p2).resolves.toBeDefined();
  client.dispose();
});

test("an instantly-dead worker is not respawned; requests reject fast", async () => {
  const { client } = freshClient(1000);
  const first = FakeWorker.instances[0]!;
  first.fail("script 404");
  expect(FakeWorker.instances).toHaveLength(1);
  const bmp = bitmap();
  await expect(
    client.objects({ ...objectsReq(), bitmap: bmp }),
  ).rejects.toThrow("unavailable");
  expect(bmp.closed).toBe(true);
  client.dispose();
});

test("dispose rejects in-flight frames instead of leaving them hanging", async () => {
  const { client } = freshClient(60_000);
  const p = client.objects(objectsReq());
  client.dispose();
  await expect(p).rejects.toThrow("closed");
});
