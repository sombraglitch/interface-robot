// P4 pilot proof: the Calculator as a cartridge FOLDER authored
// as files (manifest.json in the store's own shape + entry slots
// + state.json + capabilities.json), read back through the real
// cartridge store in a child process against a TEST sidecar dir
// — live data/cartridges is never touched. Proves: folder format
// round-trips the store (manifest/slots/shelf), capabilities.json
// validates against the live action + ledger registries, and the
// authorizer is deny-by-default with destructive never granted.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  authorizeCartridgeAction,
  readCartridgeCapabilities,
  validateCartridgeCapabilities,
} from "../server/src/cartridge-capabilities";

const root = mkdtempSync(join(tmpdir(), "cartridge-pilot-"));
const folder = join(root, "calculator");
mkdirSync(folder, { recursive: true });

writeFileSync(
  join(folder, "manifest.json"),
  JSON.stringify(
    {
      id: "calculator",
      title: "Calculator",
      kind: "window",
      version: 1,
      entry: { html: "index.html", css: "style.css", js: "main.js" },
      state: "state.json",
      backend: null,
      permissions: { network: false, backend: false },
      createdBy: "agent",
      createdAt: "2026-12-31T00:00:00.000Z",
    },
    null,
    2,
  ),
);
writeFileSync(
  join(folder, "index.html"),
  '<div class="calc"><div class="display" data-display>0</div><div class="keys"><button data-k="7">7</button><button data-k="8">8</button><button data-k="+">+</button><button data-k="C">C</button></div></div>',
);
writeFileSync(join(folder, "style.css"), ".calc{font-family:monospace}");
writeFileSync(
  join(folder, "main.js"),
  "const d=document.querySelector('[data-display]');document.querySelectorAll('[data-k]').forEach(b=>b.addEventListener('click',()=>{const k=b.getAttribute('data-k');const cur=window.cartridge?.state?.display??'0';const next=k==='C'?'0':(cur==='0'&&/^[0-9]$/.test(k)?k:cur+k);d.textContent=next;window.cartridge?.setState({display:next});}));",
);
writeFileSync(join(folder, "state.json"), JSON.stringify({ display: "0" }));
writeFileSync(
  join(folder, "capabilities.json"),
  JSON.stringify(
    {
      permissions: [],
      guides: ["ins-library", "tool-calculator"],
      placement: { surface: "stage", slot: "library" },
    },
    null,
    2,
  ),
);

function storeReadback() {
  const script = `
    const { readCartridge, listCartridges } = require("./server/src/cartridge-store.ts");
    (async () => {
      const payload = await readCartridge("calculator");
      const list = await listCartridges();
      console.log(JSON.stringify({
        manifest: payload?.manifest ?? null,
        slotHtmlHasCalc: payload?.slots?.html?.includes("calc") ?? false,
        files: payload?.files ?? [],
        listIds: list.map((c) => c.id),
      }));
    })();
  `;
  const child = Bun.spawnSync(["bun", "-e", script], {
    cwd: new URL("../", import.meta.url).pathname,
    env: { ...process.env, SIDECAR_DIR: root },
    timeout: 15000,
  });
  if (child.exitCode !== 0) {
    throw new Error(`store child failed: ${child.stderr.toString()}`);
  }
  return JSON.parse(child.stdout.toString());
}

describe("calculator cartridge pilot (P4 proof)", () => {
  test("folder round-trips the real store: manifest, slots, shelf", () => {
    const out = storeReadback();
    expect(out.manifest?.title).toBe("Calculator");
    expect(out.manifest?.kind).toBe("window");
    expect(out.manifest?.entry?.html).toBe("index.html");
    expect(out.slotHtmlHasCalc).toBe(true);
    expect(out.files).toContain("capabilities.json");
    expect(out.listIds).toContain("calculator");
  });

  test("capabilities.json validates against live registries", async () => {
    const { capabilities, issues } = await readCartridgeCapabilities(folder);
    expect(issues).toEqual([]);
    expect(capabilities.guides).toEqual(["ins-library", "tool-calculator"]);
    expect(capabilities.placement).toEqual({
      surface: "stage",
      slot: "library",
    });
    // Self-contained pilot: empty allowlist denies every app action.
    expect(authorizeCartridgeAction(capabilities, "saveMap").allowed).toBe(false);
  });

  test("authorizer: allowlist only, destructive never, unknown refused", () => {
    const caps = validateCartridgeCapabilities({
      permissions: ["listDockWindows", "deleteCapture"],
      guides: ["ins-library"],
    }).capabilities;
    expect(authorizeCartridgeAction(caps, "listDockWindows").allowed).toBe(true);
    const destructive = authorizeCartridgeAction(caps, "deleteCapture");
    expect(destructive.allowed).toBe(false);
    expect(destructive.reason).toContain("destructive");
    expect(authorizeCartridgeAction(caps, "saveMap").allowed).toBe(false);
    expect(authorizeCartridgeAction(caps, "noSuchAction").allowed).toBe(false);
  });

  test("validator rejects unknown actions/guides and destructive grants", () => {
    const bad = validateCartridgeCapabilities({
      permissions: ["noSuchAction", "clearCanvasMemory"],
      guides: ["ins-nope"],
    });
    expect(bad.ok).toBe(false);
    const joined = bad.issues.join(" ");
    expect(joined).toContain("noSuchAction");
    expect(joined).toContain("clearCanvasMemory");
    expect(joined).toContain("ins-nope");
  });

  test("missing capabilities.json = empty default, still renders", async () => {
    const bare = join(root, "bare");
    mkdirSync(bare, { recursive: true });
    const { capabilities, issues } = await readCartridgeCapabilities(bare);
    expect(issues).toEqual([]);
    expect(capabilities.permissions).toEqual([]);
  });
});
