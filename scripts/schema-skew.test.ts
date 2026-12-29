// Schema-skew compatibility across blue/green rollback (the audit's
// smallest regression):
//
//  1. UPGRADE STEP: a populated DB at migration 0016 boots the current
//     server, 0017 applies on top, and rows written at 0016
//     (chip_arrangement, approval_gate_state) survive and stay
//     readable through their actions.
//  2. DOWNGRADE READ: a shell_layout document carrying a FORWARD
//     field (written by a newer shape) served by a gate-closed copy
//     — the exact rollback posture — reads fine with known fields
//     intact, and the stored JSON is byte-identical after the read
//     (reads never destroy).
//  3. DOWNGRADE SAVE (pinned lossy behavior): one trivial save
//     through that copy rewrites the document in its known shape and
//     the forward field is GONE. This is today's truth, pinned by
//     name so any future shell_layout field addition reckons with it
//     consciously instead of discovering it in a rollback.
//
// Throwaway DB/state under /tmp/opencode; the live data/app.db and
// services are never touched.

import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/schema-skew-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (res.ok) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}

async function postAction(
  port: number,
  action: string,
  args: Record<string, unknown>,
): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://127.0.0.1:${port}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Apply migrations 0001..0016 by hand and seed Drizzle's journal
 *  table the way the migrator leaves it, so the booted current
 *  server sees exactly one pending migration (0017). */
async function buildDbAt0016(
  dbPath: string,
): Promise<{ whenLatest: number; totalMigrations: number }> {
  const journal = JSON.parse(
    await readFile(join(repoRoot, "drizzle", "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ idx: number; when: number; tag: string }> };
  const applied = journal.entries.filter((e) => e.idx <= 15);
  const latest = journal.entries[journal.entries.length - 1];
  if (!latest || applied.length !== 16) {
    throw new Error("journal shape changed; update this test's assumptions");
  }
  const db = new Database(dbPath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC)",
  );
  const insert = db.prepare(
    "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
  );
  try {
    for (const entry of applied) {
      const sql = await readFile(
        join(repoRoot, "drizzle", `${entry.tag}.sql`),
        "utf8",
      );
      for (const stmt of sql.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) db.exec(trimmed);
      }
      insert.run(createHash("sha256").update(sql).digest("hex"), entry.when);
    }
    // Populated 0016-era rows that must survive the 0017 step.
    db.exec(
      "INSERT INTO chip_arrangement (id, arrangement_json, updated_at) VALUES (1, '{\"trayHidden\":true}', 1700000000000)",
    );
    db.exec(
      "INSERT INTO approval_gate_state (id, enabled, updated_at) VALUES (1, 0, 1700000000000)",
    );
  } finally {
    db.close();
  }
  return {
    whenLatest: latest.when,
    totalMigrations: journal.entries.length,
  };
}

test(
  "0016→current step preserves populated rows; gate-closed read keeps forward-field JSON byte-identical; old-shape save drops it (known lossy downgrade-save)",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    const dbPath = join(dir, "app.db");
    const { whenLatest, totalMigrations } = await buildDbAt0016(dbPath);
    await mkdir(join(dir, "run-a"), { recursive: true });
    await mkdir(join(dir, "run-b"), { recursive: true });
    await mkdir(join(dir, "blobs"), { recursive: true });
    await mkdir(join(dir, "cartridges"), { recursive: true });

    const envFor = (
      appPort: number,
      sidecarPort: number,
      runDir: string,
      migrate: boolean,
    ): Record<string, string> => {
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined) env[key] = value;
      }
      Object.assign(env, {
        PORT: String(appPort),
        SIDECAR_PORT: String(sidecarPort),
        HOST: "127.0.0.1",
        SUPERVISOR_DIR: runDir,
        DATABASE_URL: `file:${dbPath}`,
        BLOB_DIR: join(dir, "blobs"),
        SIDECAR_DIR: join(dir, "cartridges"),
        TERMINAL_SERVICE_URL: "",
        TERMINAL_HOST: "",
        IR_MIGRATE_ON_START: migrate ? "1" : "0",
      });
      return env;
    };

    const portA = freePort();
    const sidecarA = freePort();
    const portB = freePort();
    const sidecarB = freePort();
    const serverA = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: envFor(portA, sidecarA, join(dir, "run-a"), true),
      stdout: "ignore",
      stderr: "ignore",
    });
    let serverB: ReturnType<typeof Bun.spawn> | undefined;
    try {
      // --- Phase 1: 0016 → current (0017 shell_layout, 0018
      // overlay_widgets) on a populated DB. ---
      expect(
        await waitHealthy(`http://127.0.0.1:${portA}/health`, 30_000),
      ).toBe(true);

      const probe = new Database(dbPath, { readonly: true });
      const tables = probe
        .query("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name)).toContain("shell_layout");
      // Migration 0018: the separate overlay-widget ledger exists and is
      // independent from canvas creation storage.
      expect(tables.map((t) => t.name)).toContain("overlay_widgets");
      const applied = probe
        .query("SELECT COUNT(*) AS n, MAX(created_at) AS max_when FROM __drizzle_migrations")
        .get() as { n: number; max_when: number };
      expect(applied.n).toBe(totalMigrations);
      expect(applied.max_when).toBe(whenLatest);
      probe.close();

      const chip = await postAction(portA, "getChipArrangement", {});
      expect(chip.status).toBe(200);
      expect(chip.body.trayHidden).toBe(true);
      const gates = await postAction(portA, "getApprovalGates", {});
      expect(gates.status).toBe(200);
      expect(gates.body.enabled).toBe(false);

      // --- Phase 2: forward-field document, gate-closed (old) copy. ---
      const forwardDoc = {
        version: 1,
        avatar: { skin: "retro", scale: 1, muted: false },
        capabilities: {
          placements: [
            {
              capabilityId: "menu.open",
              x: 10,
              y: 10,
              size: 44,
              color: "#3dff73",
              label: "Menu",
            },
          ],
        },
        futureField: "from-the-future",
      };
      const writer = new Database(dbPath);
      writer
        .prepare(
          "INSERT INTO shell_layout (id, layout_json, updated_at) VALUES (1, ?, 1700000000000) ON CONFLICT(id) DO UPDATE SET layout_json = excluded.layout_json",
        )
        .run(JSON.stringify(forwardDoc));
      writer.close();

      serverB = Bun.spawn({
        cmd: [process.execPath, "server/src/server.ts"],
        cwd: repoRoot,
        env: envFor(portB, sidecarB, join(dir, "run-b"), false),
        stdout: "ignore",
        stderr: "ignore",
      });
      expect(
        await waitHealthy(`http://127.0.0.1:${portB}/health`, 30_000),
      ).toBe(true);

      const readRaw = () => {
        const db = new Database(dbPath, { readonly: true });
        const row = db
          .query("SELECT layout_json FROM shell_layout WHERE id = 1")
          .get() as { layout_json: string };
        db.close();
        return row.layout_json;
      };
      const beforeRead = readRaw();

      const layout = await postAction(portB, "getShellLayout", {});
      expect(layout.status).toBe(200);
      expect(layout.body.avatar.skin).toBe("retro");
      expect(layout.body.capabilities.placements[0].capabilityId).toBe(
        "menu.open",
      );
      // Reads never destroy: stored JSON byte-identical after serving.
      expect(readRaw()).toBe(beforeRead);

      // --- Phase 3: PINNED known-lossy behavior. A trivial save
      // through the gate-closed copy rewrites the document in its
      // known shape; the forward field does not survive. This pins
      // today's semantics by name — changing it (e.g. passthrough of
      // unknown fields on save) must update this test deliberately. ---
      const save = await postAction(portB, "saveShellLayout", {
        avatar: { scale: 1.25 },
      });
      expect(save.status).toBe(200);
      const afterSave = JSON.parse(readRaw()) as any;
      expect(afterSave.avatar.scale).toBe(1.25);
      expect(afterSave.capabilities.placements[0].capabilityId).toBe(
        "menu.open",
      );
      expect(afterSave.futureField).toBeUndefined();
    } finally {
      try {
        serverB?.kill("SIGTERM");
      } catch {}
      try {
        serverA.kill("SIGTERM");
      } catch {}
      await serverA.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  180_000,
);
