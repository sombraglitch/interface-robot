// Connectivity probe ports: the sidecar default follows the active
// slot convention (same rule as the supervisor contract), including
// from slot-dir processes — env-only resolution probed legacy 3002
// forever after a flip.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultPorts } from "./connectivity";

const TEST_PREFIX = "/tmp/opencode/connectivity-test-";

test("defaultPorts sidecar follows slot convention from root and slot-dir envs", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const keys = [
    "SUPERVISOR_DIR",
    "SIDECAR_PORT",
    "BLUE_SIDECAR_PORT",
    "GREEN_SIDECAR_PORT",
  ] as const;
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.SUPERVISOR_DIR = dir;
    delete process.env.SIDECAR_PORT;
    delete process.env.BLUE_SIDECAR_PORT;
    delete process.env.GREEN_SIDECAR_PORT;
    expect(defaultPorts().sidecar).toBe(3002);
    await mkdir(join(dir, "green"), { recursive: true });
    await writeFile(join(dir, "active"), "green\n");
    expect(defaultPorts().sidecar).toBe(3022);
    process.env.GREEN_SIDECAR_PORT = "4022";
    expect(defaultPorts().sidecar).toBe(4022);
    delete process.env.GREEN_SIDECAR_PORT;
    // Slot-dir env: pointer lives at the parent root.
    process.env.SUPERVISOR_DIR = join(dir, "green");
    expect(defaultPorts().sidecar).toBe(3022);
    process.env.SIDECAR_PORT = "3456";
    expect(defaultPorts().sidecar).toBe(3456);
  } finally {
    for (const k of keys) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
