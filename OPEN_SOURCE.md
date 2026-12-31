# Open-source register

This project happily builds on open-source components. Rule of the
house: **free to use, properly documented.** Every third-party
component we ship or rely on is listed here with its license and
upstream. When a dependency is added, add its row here *before*
it ships. Distributions (APK, bundle, release tarball) must carry
the license notices of the components they include — MIT and
Apache-2.0 both require keeping the copyright/license notice;
generated `THIRD_PARTY_NOTICES` will be produced for any APK build.

Licenses referenced: MIT and Apache-2.0 are permissive (use,
modify, redistribute, with notice kept). GPL-family licenses are
copyleft: *using* a GPL program on the device triggers no
obligations; *redistributing* a modified GPL program would
require offering its source. We currently only *use* GPL tools
on-device (see below), we do not redistribute them modified.

## This project

Interface Robot's own code is licensed under the MIT License
(see `LICENSE` in the repository root). Third-party components
below remain under their own licenses.

## Research references and attribution (not shipped)

This project learned shape and concepts from outside research, but no
source code from these projects was copied or adapted into this repository.
Interface Robot's own vocabulary is used throughout (`host slot`, `preview
shell`, `host primitive`, `capability bridge`, `App-root host layer`, etc.); a
tracked-file audit found no external project-specific names to rename in
code, comments, docs, or tests.

### Dependencies used

- None of the research projects listed below are dependencies.
- The only VM used in research was **`quickjs-emscripten@0.32.0` (MIT)**,
installed solely in a throwaway `/tmp/opencode/interface-robot-isolation-proof`
directory. It is not in `package.json`, `bun.lock`, or the repository, and no
repo dependency was added.
- The isolation proof is throwaway `/tmp` only: no repo dependency or code was
added.

### Code adapted or copied with license notice

- **None.** No code or assets were copied or adapted from Capturia, Moi,
reearth/zushi, Google A2UI, or quickjs-emscripten.

### Concept / shape inspiration

| Project | License | Attribution / use |
|---|---|---|
| Capturia | MIT | Concept and shape inspiration only; no code copied or adapted. |
| Moi | Elastic License 2.0 | Concepts only; no code copied or adapted; not a dependency. |
| Google A2UI | Apache-2.0 | Concept and shape reference for declarative agent-to-interface pieces; no code copied or adapted. |
| reearth/zushi | Unresolved / ambiguous — package says MIT, but no LICENSE file was present | Research reference for the QuickJS VM plus opaque-origin sandboxed-iframe boundary; no code or dependency adopted. |

### Research reference only

| Project / component | Version | License | Attribution / use |
|---|---|---|---|
| quickjs-emscripten | 0.32.0 | MIT | Throwaway `/tmp/opencode/interface-robot-isolation-proof` proof only; not a repo dependency and no repo code added. Its package ships a `LICENSE` file (`The MIT License`, Jake Teton-Landis). |

## Shipped in the repo (npm dependencies, see `package.json`)

| Component | Version (pinned in deps) | License | Upstream |
|---|---|---|---|
| React / ReactDOM | 19.2.5 | MIT | facebook/react |
| @tanstack/react-query | 5.100.10 | MIT | TanStack/query |
| zod | 4.4.3 | MIT | colinhacks/zod |
| @modelcontextprotocol/sdk | 1.32.3 | MIT | modelcontextprotocol/typescript-sdk |
| drizzle-orm | 0.45.2 | Apache-2.0 | drizzle-team/drizzle-orm |
| @libsql/client | 0.14.0 | MIT | tursodatabase/libsql-client-ts |
| @mediapipe/tasks-vision | ^1.3.0 | Apache-2.0 | google-ai-edge/mediapipe |
| @spelling-creator/spellophone (espeak-ng WASM, bundled into the voice worker) | 0.2.1 | GPL-3.0-or-later | Spelling-Creator/spellophone (espeak-ng upstream) |
| @xterm/xterm + addons | ^6.0.0 / ^0.11,0.16 | MIT | xtermjs/xterm.js |
| @xterm/addon-webgl | ^0.19.0 | MIT | xtermjs/xterm.js |
| acorn | ^8.19.0 | MIT | acornjs/acorn |
| html-to-image | ^1.11.13 | MIT | bubkoo/html-to-image |
| three (avatar 3D skin) | ^0.188.0 | MIT | mrdoob/three.js |
| @types/three (build only) | ^0.188.0 | MIT | DefinitelyTyped/DefinitelyTyped |
| web-push | ^4.0.0 | MIT | web-push-libs/web-push |
| @types/web-push (build only) | ^3.6.4 | MIT | DefinitelyTyped/DefinitelyTyped |
| recharts | 2.15.3 | MIT | recharts/recharts |
| tailwindcss (+ safe-area plugin) | devDeps | MIT | tailwindlabs/tailwindcss |
| typescript (build only) | devDep | Apache-2.0 | microsoft/TypeScript |
| @types/* (acorn, bun, react, react-dom) | devDeps | MIT | DefinitelyTyped/DefinitelyTyped |
| bun-plugin-tailwind | 0.0.15 | MIT | tailwindlabs/tailwindcss |
| tailwindcss-safe-area | 1.3.0 | MIT | mvllow/tailwindcss-safe-area |

## Runtime on the device (used, not redistributed by this repo)

| Component | License | How used |
|---|---|---|
| Bun | MIT | Server runtime + client bundler on the phone |
| Termux | GPL-3.0 | Host environment the server runs in; used as-is on-device, not shipped or modified by this project |
| proot-distro / proot | GPL-2.0 | Linux userland container Termux provides; used as-is |
| Shizuku | Apache-2.0 | Shell-level device access (`adb` transport + `rish`); stock upstream build, unmodified |
| OpenAI API | commercial terms | Model/TTS provider (no code redistributed) |
| Open-Meteo | CC BY 4.0 (data) | Weather data for the library Weather app, fetched at runtime |

## Planned for an app wrapper (Tier 2) — document before use

If/when the client is wrapped in a native Android shell, the
preferred components are permissive-only:

| Candidate | License | Notes |
|---|---|---|
| AndroidX libraries (AppCompat, WebKit) | Apache-2.0 | Google's Android libraries |
| Capacitor core/android | MIT | WebView wrapper; its CLI pulls the Android SDK (build-time only) |
| Kotlin (language + stdlib) | Apache-2.0 | If the wrapper is hand-written native |

GPL components are *not* planned inside any shipped APK. If that
ever changes, stop and sort out source-offer obligations first.

## How to add a component

1. Add a row above (name, version, license, upstream) in the same
   commit/release that introduces it.
2. Keep its license text reachable (upstream repo) and include it
   in generated third-party notices for binary distributions.
3. If its license is copyleft (GPL/LGPL/AGPL), note how it's used
   (runtime-only vs. linked/shipped) — linked/shipped copyleft
   needs an owner decision before it lands.
