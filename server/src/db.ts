// Local database: Drizzle ORM over SQLite (libsql), replacing the
// Space's `ctx.db`. Same tables, same schema (`./schema.ts`), same
// migrations (`drizzle/0001–0007` replayed verbatim, in order — do not
// squash without replaying the backfill logic).
//
// Env: DATABASE_URL — a libsql URL, default `file:./data/app.db`
// (relative to the repo root, where `bun run start` runs from).

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createClient } from "@libsql/client";
import * as schema from "./schema";

export type Db = LibSQLDatabase<typeof schema>;

let db: Db | undefined;

export function getDb(): Db {
  if (!db) {
    const url = process.env.DATABASE_URL ?? "file:./data/app.db";
    // libsql does not create parent directories for a local file:
    // make sure `./data/` exists first.
    if (url.startsWith("file:")) {
      const filePath = url.slice("file:".length);
      mkdirSync(dirname(resolve(filePath)), { recursive: true });
    }
    db = drizzle(createClient({ url }), { schema });
  }
  return db;
}

function migrationsFolder(): string {
  // server/src/db.ts -> repo root is two levels up.
  return fileURLToPath(new URL("../../drizzle", import.meta.url));
}

/**
 * Replay any pending migrations. Idempotent (Drizzle tracks applied
 * migrations in `__drizzle_migrations`). Called at server start and
 * by `bun run migrate`.
 */
export async function migrateDb(): Promise<void> {
  await migrate(getDb(), { migrationsFolder: migrationsFolder() });
}
