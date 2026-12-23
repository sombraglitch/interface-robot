// Terminal demand-wake tests. No real network or process is used: both
// seams (health probe, ensure spawn) are injected. The real end-to-end path
// is verified by running the server against a throwaway terminal service.

import { expect, test } from "bun:test";
import {
  ensureTerminalForDemand,
  wakeTerminalService,
  type TerminalWakeOptions,
} from "../server/src/terminal-wake";

// Nothing listens here; every test injects both seams.
const URL_BASE = "http://127.0.0.1:9";

type Spawn = NonNullable<TerminalWakeOptions["spawn"]>;

test("demand while healthy never wakes the service", async () => {
  let spawns = 0;
  const ok = await ensureTerminalForDemand({
    terminalUrl: URL_BASE,
    reachable: async () => true,
    spawn: () => {
      spawns++;
      return { exited: Promise.resolve(0), kill: () => {} };
    },
  });
  expect(ok).toBe(true);
  expect(spawns).toBe(0);
});

test("concurrent demands share one wake and wait for readiness", async () => {
  let spawns = 0;
  let up = false;
  const spawn: Spawn = () => {
    spawns++;
    up = true;
    return { exited: Promise.resolve(0), kill: () => {} };
  };
  const reachable = async () => up;
  const [a, b] = await Promise.all([
    ensureTerminalForDemand({ terminalUrl: URL_BASE, reachable, spawn }),
    ensureTerminalForDemand({ terminalUrl: URL_BASE, reachable, spawn }),
  ]);
  expect(spawns).toBe(1);
  expect(a && b).toBe(true);
});

test("a failed wake gives up without polling", async () => {
  let probes = 0;
  const ok = await ensureTerminalForDemand({
    terminalUrl: URL_BASE,
    reachable: async () => {
      probes++;
      return false;
    },
    spawn: () => ({ exited: Promise.resolve(1), kill: () => {} }),
  });
  expect(ok).toBe(false);
  // One probe before the wake; none after a failed wake.
  expect(probes).toBe(1);
});

test("readiness polling is bounded", async () => {
  const started = Date.now();
  const ok = await ensureTerminalForDemand({
    terminalUrl: URL_BASE,
    reachable: async () => false,
    spawn: () => ({ exited: Promise.resolve(0), kill: () => {} }),
    readyWaitMs: 100,
  });
  expect(ok).toBe(false);
  expect(Date.now() - started).toBeLessThan(1_000);
});

test("a hung wake gives up at the timeout without killing the child", async () => {
  let killed = false;
  let resolveExit: ((code: number) => void) | null = null;
  const exited = new Promise<number>((r) => {
    resolveExit = r;
  });
  const started = Date.now();
  const ok = await wakeTerminalService({
    terminalUrl: URL_BASE,
    timeoutMs: 50,
    spawn: () => ({
      exited,
      kill: () => {
        killed = true;
      },
    }),
  });
  expect(ok).toBe(false);
  // The ensure child is abandoned, never killed: it may hold the supervisor
  // lock mid-start, and a killed holder lets a second copy start.
  expect(killed).toBe(false);
  expect(Date.now() - started).toBeLessThan(1_000);
  // It may still finish later; that must not throw or hang the test.
  resolveExit!(0);
  expect(await exited).toBe(0);
});
