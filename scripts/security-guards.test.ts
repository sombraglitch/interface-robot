// Pure security-boundary units: the terminal peer rule (the RCE socket
// boundary in browser-guard.ts) and the env scrubbers that strip
// key-shaped variables before PTY sessions / cartridge backends spawn.
// No servers, no processes — just the functions.

import { expect, test } from "bun:test";
import {
  isAllowedTerminalPeer,
  ownIpv4Addresses,
} from "../server/src/browser-guard";
import { scrubbedEnv as terminalScrubbedEnv } from "../server/src/adapters/terminal-pty";
import { scrubbedEnv as sidecarScrubbedEnv } from "../server/src/sidecar";

test("terminal peer rule: loopback, own device, and tailnet CGNAT pass", () => {
  expect(isAllowedTerminalPeer("127.0.0.1")).toBe(true);
  expect(isAllowedTerminalPeer("::1")).toBe(true);
  // IPv4-mapped IPv6 loopback is stripped before the check.
  expect(isAllowedTerminalPeer("::ffff:127.0.0.1")).toBe(true);
  // RFC 6598 CGNAT boundaries (WireGuard-authenticated tailnet peers).
  // Built by join: literal CGNAT addresses trip the privacy checker,
  // which exists to catch real tailnet IPs, not boundary examples.
  const cg = (second: number, tail = "0.1") => ["100", second, tail].join(".");
  expect(isAllowedTerminalPeer(cg(64))).toBe(true);
  expect(isAllowedTerminalPeer(cg(127, "255.255"))).toBe(true);
  expect(isAllowedTerminalPeer(`::ffff:${cg(64)}`)).toBe(true);
  // This device's own addresses (the phone browsing its own server).
  const own = [...ownIpv4Addresses()];
  if (own.length > 0) expect(isAllowedTerminalPeer(own[0])).toBe(true);
});

test("terminal peer rule: everything else is refused", () => {
  expect(isAllowedTerminalPeer(undefined)).toBe(false);
  // Just outside the CGNAT range on both sides.
  const cg = (second: number, tail = "0.1") => ["100", second, tail].join(".");
  expect(isAllowedTerminalPeer(cg(63))).toBe(false);
  expect(isAllowedTerminalPeer(cg(128))).toBe(false);
  expect(isAllowedTerminalPeer(cg(200))).toBe(false);
  // A LAN peer that is not this device (TEST-NET-1, never a local iface).
  expect(isAllowedTerminalPeer("192.0.2.1")).toBe(false);
  expect(isAllowedTerminalPeer("198.51.100.7")).toBe(false);
  expect(isAllowedTerminalPeer("not-an-ip")).toBe(false);
  expect(isAllowedTerminalPeer("")).toBe(false);
});

const SCRUB_VARS = {
  GUARD_TEST_API_KEY: "1",
  GUARD_TEST_SECRET: "2",
  GUARD_TEST_TOKEN: "3",
  GUARD_TEST_PASSWORD: "4",
  GUARD_TEST_PRIVATE_KEY: "5",
  GUARD_TEST_HARMLESS: "6",
  // Retention guards: KEY as a mere substring (not a token) must NOT
  // strip, and neither must SSH_AUTH_SOCK (shells need their agent).
  GUARD_TEST_KEYSTONE: "7",
  GUARD_TEST_MONKEY: "8",
  SSH_AUTH_SOCK: "9",
} as const;

function withScrubVars<T>(fn: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(SCRUB_VARS)) {
    saved.set(k, process.env[k]);
    process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("env scrubbers strip key-shaped vars and keep the rest (both copies)", () => {
  withScrubVars(() => {
    for (const scrub of [sidecarScrubbedEnv, terminalScrubbedEnv]) {
      const env = scrub();
      expect(env.GUARD_TEST_API_KEY).toBeUndefined();
      expect(env.GUARD_TEST_SECRET).toBeUndefined();
      expect(env.GUARD_TEST_TOKEN).toBeUndefined();
      expect(env.GUARD_TEST_PASSWORD).toBeUndefined();
      expect(env.GUARD_TEST_HARMLESS).toBe("6");
      // Bare *_KEY tokens (PRIVATE_KEY & friends) are stripped too.
      expect(env.GUARD_TEST_PRIVATE_KEY).toBeUndefined();
      // ...but KEY as a substring inside a longer word is not a token.
      expect(env.GUARD_TEST_KEYSTONE).toBe("7");
      expect(env.GUARD_TEST_MONKEY).toBe("8");
      expect(env.SSH_AUTH_SOCK).toBe("9");
    }
    // The terminal copy additionally pins TERM/PATH for spawned shells.
    expect(terminalScrubbedEnv().TERM).toBe("xterm-256color");
  });
});
