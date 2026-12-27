// Regression guard for the 2026-12-26 delegation backup loop:
// the importer snapshots the previous canvas into
// delegations/backup-<ts>/, and the watcher/finder treated those
// snapshots as delegations — re-importing a backup wrote another
// backup, recursively, until thousands of backup folders existed
// and fs.watch died with ENOSPC. Backup folders must never be
// treated as delegations anywhere delegations are enumerated.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  importDelegationSlots,
  isDelegationTaskDir,
} from "../server/src/actions/canvas-state";

const repoRoot = join(import.meta.dir, "..");

test("isDelegationTaskDir accepts real delegations and rejects backup snapshots", () => {
  for (const name of [
    "capability-batch-three-panel",
    "capability-test-panel",
    "build-1",
    "canvas-background",
    "a",
  ]) {
    expect(isDelegationTaskDir(name), name).toBe(true);
  }
  for (const name of [
    "backup-my5gce5q",
    "backup-abc123",
    "backup-",
    "../escape",
    "a/b",
    "has space",
    "",
    "x".repeat(61),
  ]) {
    expect(isDelegationTaskDir(name), name).toBe(false);
  }
});

test("importDelegationSlots refuses backup folders before touching disk or db", async () => {
  await expect(
    importDelegationSlots({} as never, "backup-my5gce5q"),
  ).rejects.toThrow('Invalid delegation task id "backup-my5gce5q".');
  await expect(
    importDelegationSlots({} as never, "../escape"),
  ).rejects.toThrow('Invalid delegation task id "../escape".');
});

test("every delegation enumeration goes through isDelegationTaskDir", async () => {
  const server = await readFile(join(repoRoot, "server/src/server.ts"), "utf8");
  // Poll scan skips backups and non-delegations.
  expect(server).toContain("!isDelegationTaskDir(entry.name)");
  // fs.watch handler skips backups before scheduling any import.
  expect(server).toContain("if (!isDelegationTaskDir(taskId)) return;");
  // The old bare task-dir regex (which matched backup-*) is gone.
  expect(server).not.toContain("TASK_DIR");

  const terminal = await readFile(
    join(repoRoot, "server/src/actions/terminal.ts"),
    "utf8",
  );
  // The terminal-exec newest-DONE finder skips backups.
  expect(terminal).toContain("!isDelegationTaskDir(entry.name)");
  expect(terminal).not.toContain("/^[A-Za-z0-9_-]{1,60}$/.test(entry.name)");

  const canvasState = await readFile(
    join(repoRoot, "server/src/actions/canvas-state.ts"),
    "utf8",
  );
  // The importer itself refuses backup ids (defense in depth).
  expect(canvasState).toContain("if (!isDelegationTaskDir(taskId))");
});
