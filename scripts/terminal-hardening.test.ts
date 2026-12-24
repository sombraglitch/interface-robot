// PTY hot-path hardening: batched scrollback eviction and coalesced resize
// registry write-backs. Pure helpers over the adapter's exported seams.

import { expect, test } from "bun:test";
import {
  createResizeWriteCoalescer,
  evictScrollback,
} from "../server/src/adapters/terminal-pty";

test("evictScrollback drops the oldest half at a time and keeps one chunk", () => {
  const chunks = Array.from({ length: 100 }, () => ({ byteLength: 100 }));
  let buffered = chunks.reduce((n, c) => n + c.byteLength, 0);
  buffered = evictScrollback(chunks, buffered, 1000);
  expect(buffered).toBeLessThanOrEqual(1000);
  expect(buffered).toBe(chunks.reduce((n, c) => n + c.byteLength, 0));
  expect(chunks.length).toBeGreaterThan(0);

  // A single oversized chunk is kept whole (never emptied).
  const single = [{ byteLength: 5000 }];
  expect(evictScrollback(single, 5000, 1000)).toBe(5000);
  expect(single).toHaveLength(1);

  // Under the cap: untouched.
  const small = [{ byteLength: 10 }, { byteLength: 10 }];
  expect(evictScrollback(small, 20, 1000)).toBe(20);
  expect(small).toHaveLength(2);
});

test("resize writes coalesce per session to the latest size only", async () => {
  const writes: Array<[string, number, number]> = [];
  const schedule = createResizeWriteCoalescer(30, (id, cols, rows) =>
    writes.push([id, cols, rows]),
  );
  for (let i = 0; i < 5; i++) schedule("s1", 80 + i, 24);
  schedule("s2", 100, 30);
  expect(writes).toEqual([]);
  await Bun.sleep(90);
  expect(writes).toEqual([
    ["s1", 84, 24],
    ["s2", 100, 30],
  ]);
});
