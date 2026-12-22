// Standalone client bundle: Bun.build over `client/index.html`.
//
// Replaces the Space SDK's `buildClient` (same entrypoint, outdir,
// NODE_ENV define, asset naming, tailwind plugin) minus the SDK.
// Run via `bun run build:client` from the repo root. Regenerates the
// field-props file first so the bundle never drifts from the server's
// request schemas.

import { cp, rm } from "node:fs/promises";
import { basename } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";
import { generateFieldProps } from "../scripts/generate-field-props.ts";

const ENTRY = "./client/index.html";
const TERMINAL_ENTRY = "./client/terminal.html";
const CANVAS_ENTRY = "./client/canvas.html";
const AVATAR_ENTRY = "./client/avatar.html";
const DOCK_ENTRY = "./client/dock.html";
const OUTDIR = "./client/dist";

await generateFieldProps();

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
  if (changed) await Bun.write(output.path, text);
}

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
