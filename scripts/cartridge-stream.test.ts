// Cartridge stream resync policy (client/src/cartridge-stream.ts):
// edits made while the sidecar stream was down push back on reconnect;
// a clean view catches up from the server snapshot instead.

import { expect, test } from "bun:test";
import { CartridgeStreamSync } from "../client/src/cartridge-stream";

test("edits made while disconnected are pushed on sync, not overwritten", () => {
  const sync = new CartridgeStreamSync();
  sync.localPosted({ score: 1 }, true);
  sync.localPosted({ score: 2 }, false); // socket down: send failed
  expect(sync.onSync({ score: 1 })).toEqual({ push: { score: 2 } });
  // Dirty cleared: the next sync applies the server snapshot again.
  expect(sync.onSync({ score: 3 })).toEqual({ apply: { score: 3 } });
});

test("a clean reconnect applies the server snapshot", () => {
  const sync = new CartridgeStreamSync();
  sync.localPosted({ score: 1 }, true);
  // Another view saved meanwhile; we were away, nothing local pending.
  expect(sync.onSync({ score: 9 })).toEqual({ apply: { score: 9 } });
});

test("first connect with no local state applies the server snapshot", () => {
  const sync = new CartridgeStreamSync();
  expect(sync.onSync({ fresh: true })).toEqual({ apply: { fresh: true } });
  expect(sync.onSync(null)).toEqual({ apply: null });
});

test("a remote broadcast applied locally clears pending edits", () => {
  const sync = new CartridgeStreamSync();
  sync.localPosted({ score: 2 }, false);
  sync.remoteApplied({ score: 7 });
  expect(sync.onSync({ score: 7 })).toEqual({ apply: { score: 7 } });
});

test("edits posted before the first socket opens still push on sync", () => {
  const sync = new CartridgeStreamSync();
  sync.localPosted({ early: true }, false);
  expect(sync.onSync({ server: true })).toEqual({ push: { early: true } });
});
