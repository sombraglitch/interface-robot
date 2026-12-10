# Harness

How any agent harness (OpenCode, or anything else) connects to Interface
Robot. The app does not care which harness drives it — it cares that the
harness implements five functions with the contracts below. The app owns the
prompts and the zod schemas; the harness owns the model call.

## The seam: five functions

The server code in `server/src/actions.ts` currently calls these through the
Muse `ctx` object. The standalone server replaces `ctx` with a seam object
providing the same five functions. Only the `ctx.*` call sites change; the
prompts, schemas, and handler logic stay.

### 1. `inference.complete` — the agent's brain

```ts
complete(
  messages: string[],            // prompt lines, joined with "\n"
  opts: {
    schema: z.ZodType,           // structured-output schema (zod)
    images?: { dataBase64, mimeType, filename, caption }[],
    timeout_secs?: number,       // 60 for most passes
  },
): Promise<z.infer<typeof schema>>
```

- **What it is:** an LLM/vision call that returns JSON matching the given
  zod schema, with optional image attachments (base64 JPEG/PNG, up to
  4,000,000 chars each).
- **Used by:** `askAboutRegion`, `askAboutScene`, `analyzeFrame`,
  `drawFrame`, `placeOverlay`, `saveCapture`, `identifyItem`, `webSearch`,
  `chatReply` — 9 of the 26 actions. This is the hardest replacement: the
  prompts and schemas port as text, but the model, the image attachments,
  and the structured-output enforcement all need a real LLM/vision API
  behind the seam. The app's quality tracks the model's quality.
- **What the harness provides:** any image-capable model with structured
  output (JSON schema) support. The model must be able to take a base64
  image and return JSON that validates against the passed zod schema.
- **Env:** `LLM_API_KEY`, `LLM_MODEL` (see `.env.example`).

### 2. `web_search` — real web search

```ts
web_search(query: string, opts?: { timeout_secs?: number })
  : Promise<{ content: { results: { title, url?, source?, snippet? }[] } }>
```

- **What it is:** query in, results with verbatim URLs out. The app copies
  result URLs into answers and cards verbatim — the model only ever returns
  result *indices*; URLs are attached server-side from the actual results.
- **Used by:** `identifyItem`, `webSearch`, and the lookup second-pass in
  the ask/draw/place actions (when the frame can't hold the fact, the
  action searches and re-runs the pass with the results).
- **What the harness provides:** any search API. The app's contract is
  "query in, results with verbatim URLs out".
- **Env:** `SEARCH_API_KEY`.

### 3. `db` — Drizzle ORM

```ts
db: Drizzle instance over the 6 tables in server/src/schema.ts
    (region_questions, captures, saved_interfaces,
     canvas_state, canvas_creations, dock_windows)
```

- **What it is:** the same Drizzle schema, pointed at a self-hosted
  database. Migrations `drizzle/0001–0007` replay as-is.
- **Closest to today:** a local SQLite file via Drizzle + libsql (already a
  dependency). Postgres also works — same tables, same migrations.
- **Env:** `DATABASE_URL` (e.g. a file path for SQLite).

### 4. `blobs` — image storage

```ts
blobs.put(key: string, bytes: Buffer, opts: { contentType: string }): Promise<void>
blobs.get(key: string): Promise<Buffer>   // (or an equivalent read path)
```

- **What it is:** keyed storage for crops, scene frames, and capture
  images. Only the key (`image_blob_key`) is stored in SQL.
- **Used by:** `askAboutRegion`, `askAboutScene`, `saveCapture`.
- **What the harness provides:** a local filesystem directory (e.g.
  `./data/blobs/<key>`) or S3-compatible storage, behind the same
  put/get-by-key interface. Seed optionally from the Space's `blobs/`
  export if the owner wants stored images carried over.
- **Env:** `BLOB_DIR` (filesystem) or the S3 credentials.

### 5. `speak` — text to speech

```ts
speak(text: string): Promise<{ audioBase64: string, mimeType: string }>
```

- **What it is:** text in, audio out (MP3, base64-encoded, max ~8 MB).
  The client plays it. Text is at most 1500 chars.
- **Used by:** `speakReply` only. Voice *input* needs no replacement
  (browser Web Speech API).
- **What the harness provides:** any TTS API in a chosen voice. The voice
  choice is the owner's later call; any provider works as long as it
  returns audio the client can play.
- **Env:** `TTS_API_KEY`, `TTS_VOICE`.

## The RPC layer (the other half of the seam)

Beyond the five functions, the harness (or the standalone server) must serve
the client:

- **HTTP server** (Express, Bun, or any small server) exposing the 26
  actions at the same paths/shapes as `POST ./actions` — same action names,
  same request/response zod schemas. The client is typed against them and
  must not change. See [API.md](API.md).
- **Static client build** — replace `client/build.mjs`'s SDK delegate
  (`buildClient()` from `@hatch/space-sdk/build`) with a plain Vite/Bun
  client build producing `client/dist/index.html` and its assets.
- **Cache invalidation** — `ctx.invalidateQueries` becomes ordinary
  client-side React Query invalidation after the RPC layer is replaced.

## Wiring a harness (OpenCode first)

1. Implement the five functions above against your harness's own model and
   services. OpenCode owns the model call; the app owns the prompts and the
   JSON schemas.
2. Serve the 26 actions over HTTP with the same names and schemas.
3. Build the client with the plain build and serve `client/dist/`.
4. Run the smoke test in [README.md](README.md#verify-it-works).

Reference adapter (not yet written): a **Muse adapter** that keeps today's
behavior, for side-by-side comparison while the standalone adapter is built.
The standalone adapter is what OpenCode plugs into.

## What a harness must NOT change

- The 26 action names or their zod request/response schemas.
- The 0–1000 coordinate grid for tracks, marks, and body parts.
- The 3-target / 3-track hard caps.
- The slot size caps (HTML 24,000 / CSS 16,000 / JS 24,000 chars).
- The slot edit modes (`keep` / `replace` / `patch`) and the rule that slot
  CSS never sets `position`, `inset`, `width`, or `height` on `#ov-root`.
- The per-session-only conversation memory (never persisted server-side).
