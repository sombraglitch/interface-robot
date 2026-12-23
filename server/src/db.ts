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
import { createClient, type Client } from "@libsql/client";
import * as schema from "./schema";

export type Db = LibSQLDatabase<typeof schema>;

let db: Db | undefined;
let client: Client | undefined;

function getClient(): Client {
  if (!client) {
    const url = process.env.DATABASE_URL ?? "file:./data/app.db";
    // libsql does not create parent directories for a local file:
    // make sure `./data/` exists first.
    if (url.startsWith("file:")) {
      const filePath = url.slice("file:".length);
      mkdirSync(dirname(resolve(filePath)), { recursive: true });
    }
    client = createClient({ url });
  }
  return client;
}

export function getDb(): Db {
  if (!db) db = drizzle(getClient(), { schema });
  return db;
}

/** How long a writer waits for another copy's lock instead of failing. */
export const DB_BUSY_TIMEOUT_MS = Math.max(
  0,
  Math.trunc(Number(process.env.IR_DB_BUSY_TIMEOUT_MS ?? 5000)) || 0,
);

/**
 * Settings every copy sharing the database needs, applied per connection:
 * WAL (readers never block the one writer) and a busy timeout (a writer
 * waits for another copy's lock instead of failing with SQLITE_BUSY).
 * Idempotent, and called at each process start before any query.
 */
export async function configureDb(): Promise<void> {
  const c = getClient();
  try {
    await c.execute("PRAGMA journal_mode = WAL");
  } catch (err) {
    // A filesystem without WAL support must not take the app down.
    console.warn(
      `db: WAL unavailable (${
        err instanceof Error ? err.message : String(err)
      }); continuing with the default journal.`,
    );
  }
  await c.execute(`PRAGMA busy_timeout = ${DB_BUSY_TIMEOUT_MS}`);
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
  await configureDb();
  await migrate(getDb(), { migrationsFolder: migrationsFolder() });
}
