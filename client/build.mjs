// Standalone client bundle: Bun.build over `client/index.html`.
//
// Replaces the Space SDK's `buildClient` (same entrypoint, outdir,
// NODE_ENV define, asset naming, tailwind plugin) minus the SDK.
// Run via `bun run build:client` from the repo root. Regenerates the
// field-props file first so the bundle never drifts from the server's
// request schemas.

import { cp, rm } from "node:fs/promises";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import tailwindPlugin from "bun-plugin-tailwind";
import { generateFieldProps } from "../scripts/generate-field-props.ts";

const ENTRY = "./client/index.html";
const TERMINAL_ENTRY = "./client/terminal.html";
const CANVAS_ENTRY = "./client/canvas.html";
const AVATAR_ENTRY = "./client/avatar.html";
const DOCK_ENTRY = "./client/dock.html";
const OUTDIR = "./client/dist";

await generateFieldProps();

// ---- The workers ----
// Both are built separately (in memory) so their content hashes are known
// before the main bundle is written: the bundle references them by stable
// paths ("/tracker-worker.js", "/voice-worker.js") which the loop below
// rewrites to the hashed names. Hashed on purpose — the service worker
// caches unhashed static files forever, and a pinned old engine would be a
// real bug.
//
// The tracker worker is a CLASSIC (IIFE) worker: the MediaPipe runtime's
// wasm loader uses importScripts, which module workers don't allow, and a
// self-contained bundle needs no module imports. The voice worker (espeak-ng
// WASM) has no such constraint and is a module worker, because its glue
// resolves assets relative to import.meta.url.
async function buildWorker({ entry, ref, base, format }) {
  const built = await Bun.build({
    entrypoints: [entry],
    format,
    minify: true,
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
  });
  if (!built.success) {
    for (const log of built.logs) console.error(log);
    throw new Error(`${base} build failed; see logged diagnostics`);
  }
  const output = built.outputs.find(
    (o) => o.kind === "entry-point" && o.path.endsWith(".js"),
  );
  if (!output) throw new Error(`${base} entry was not emitted`);
  const text = await output.text();
  return {
    ref,
    text,
    name: `${base}-${createHash("sha256").update(text).digest("hex").slice(0, 10)}.js`,
  };
}

const workers = [
  await buildWorker({
    entry: "./client/src/tracker-worker.ts",
    ref: "/tracker-worker.js",
    base: "tracker-worker",
    format: "iife",
  }),
  await buildWorker({
    entry: "./client/src/voice-worker.ts",
    ref: "/voice-worker.js",
    base: "voice-worker",
    format: "esm",
  }),
];

await rm(OUTDIR, { force: true, recursive: true });
const result = await Bun.build({
  entrypoints: [ENTRY, TERMINAL_ENTRY, CANVAS_ENTRY, AVATAR_ENTRY, DOCK_ENTRY],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("Client build failed; see logged diagnostics");
}

// Bun writes imported assets to `assets/<name>-<hash>.<ext>` but emits
// the JS/CSS import URL as a bare `./<name>-<hash>.<ext>` — without the
// `assets/` directory prefix. Re-prefix only the bare imported-asset
// URLs to `./assets/...` so they resolve against the dist dir the
// standalone server serves at `/`. This is idempotent
// (`./assets/<f>` does not contain `./<f>`).
const assetFiles = result.outputs
  .filter((output) => output.kind === "asset")
  .map((output) => basename(output.path));
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) {
      text = text.split(bare).join(`./assets/${name}`);
      changed = true;
    }
  }
  for (const worker of workers) {
    if (text.includes(worker.ref)) {
      text = text.split(worker.ref).join(`/${worker.name}`);
      changed = true;
    }
  }
  if (changed) await Bun.write(output.path, text);
}

// The worker files go beside the entries at the dist root, under their
// content hashes (the main bundle now references those exact names).
for (const worker of workers) {
  await Bun.write(`${OUTDIR}/${worker.name}`, worker.text);
}

// The espeak-ng WASM engine and its data ship beside the client: the voice
// worker loads them from this app's own origin, so a synthesized line needs
// no external service. Copied (not bundled) because they are large binary
// assets fetched at runtime by URL.
await cp(
  "./node_modules/@spelling-creator/spellophone/wasm/espeak-ng.wasm",
  `${OUTDIR}/espeak-ng.wasm`,
);
await cp(
  "./node_modules/@spelling-creator/spellophone/espeak-ng-data",
  `${OUTDIR}/espeak-ng-data`,
  { recursive: true },
);

// Static public files (PWA manifest, service worker, icons) are
// ALSO copied to stable paths at the dist root — Bun.build emits
// the href-referenced copies as hashed assets, but the manifest's
// icon entries and the SW registration need stable
// /manifest.webmanifest, /sw.js, /icons/* URLs. Without this the
// installable-app shell would vanish on the rm -rf of OUTDIR.
await cp("./client/manifest.webmanifest", `${OUTDIR}/manifest.webmanifest`);
await cp("./client/terminal.webmanifest", `${OUTDIR}/terminal.webmanifest`);
await cp("./client/canvas.webmanifest", `${OUTDIR}/canvas.webmanifest`);
await cp("./client/avatar.webmanifest", `${OUTDIR}/avatar.webmanifest`);
await cp("./client/sw.js", `${OUTDIR}/sw.js`);
await cp("./client/terminal-sw.js", `${OUTDIR}/terminal-sw.js`);
await cp("./client/canvas-sw.js", `${OUTDIR}/canvas-sw.js`);
await cp("./client/avatar-sw.js", `${OUTDIR}/avatar-sw.js`);
await cp("./client/icons", `${OUTDIR}/icons`, { recursive: true });
