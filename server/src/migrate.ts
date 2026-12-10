// One-shot migration runner: `bun run migrate`.
// Replays any pending migrations from `drizzle/` (idempotent).
// The server also runs this automatically on start.

import { migrateDb } from "./db";

await migrateDb();
console.log("Migrations up to date.");
