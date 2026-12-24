// The cartridge store (roadmap Phase 2, docs/file-backed-windows.md in
// the phone-setup repo): windows as folders on disk under the sidecar
// root. One folder per window carries its manifest, its three code
// slots, its own persistent state, and whatever else it owns.
//
// The rules this module enforces, in one place so the sidecar server
// and the app's actions can never drift apart:
//  - FOLDERS ARE THE TRUTH. A folder with a usable manifest (or the
//    legacy slot files) is a cartridge, registry or not. The registry
//    (`registry.json`) is only the shelf ORDER and the pinned flags;
//    it is reconciled from the folders on every list.
//  - FOLDER JAIL. Ids are validated and every path resolves inside
//    `data/cartridges/<id>/`; symlinks are refused, both for the
//    cartridge folder itself and for any file reached through it.
//  - ATOMIC WRITES. Slots, manifest, and state are written to a temp
//    file in the same folder and renamed into place, so a crash
//    mid-save can never leave a half-written game or a corrupt save.
//  - ONE FORMAT. `manifest.json` names the entry files and the state
//    file. Folders from Phase 1 (slots.html/css/js, no manifest) keep
//    working: their manifest is synthesized from what is on disk.
//
// The sidecar hosts these folders (serving, watching, state bridge);
// this module is the storage layer both sides share.

import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export const CARTRIDGE_ROOT = resolve(
  process.env.SIDECAR_DIR ?? "data/cartridges",
);

/** A cartridge id: letters, digits, dash, underscore; never a path.
 *  Matches the sidecar's original id rule, so Phase 1 folders keep
 *  working; names starting with "_" (the scratch slot) are legal but
 *  stay off the shelf. */
export const CARTRIDGE_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

/** Per-file ceiling for anything the store reads or writes (the slot
 *  caps themselves are enforced by the actions that ship slot code). */
export const MAX_CARTRIDGE_FILE_BYTES = 1_000_000;

export const DEFAULT_ENTRY = {
  html: "index.html",
  css: "style.css",
  js: "main.js",
} as const;

/** The legacy Phase 1 names, still honored for folders without a
 *  manifest. */
export const LEGACY_ENTRY = {
  html: "slots.html",
  css: "slots.css",
  js: "slots.js",
} as const;

export type CartridgeEntry = { html: string; css: string; js: string };
export type CartridgeSlots = { html: string; css: string; js: string };

export type CartridgeBackend = {
  command: string[];
  protocol: string;
};

export type CartridgeManifest = {
  id: string;
  title: string;
  kind: string;
  version: number;
  entry: CartridgeEntry;
  state: string;
  backend: CartridgeBackend | null;
  permissions: { network: boolean; backend: boolean };
  createdBy: string;
  createdAt: string;
};

export type CartridgeSummary = {
  id: string;
  title: string;
  kind: string;
  pinned: boolean;
  lastOpenedAt: string | null;
  files: string[];
};

export type CartridgePayload = {
  id: string;
  manifest: CartridgeManifest;
  slots: CartridgeSlots;
  state: unknown;
  files: string[];
};

type RegistryEntry = {
  id: string;
  title: string;
  kind: string;
  pinned: boolean;
  lastOpenedAt: string | null;
};

type Registry = { version: 1; entries: RegistryEntry[] };

const REGISTRY_FILE = "registry.json";
// Cross-process guard for the registry's read-modify-write. A dotfile in the
// cartridge root, so the folder scan (directories only) never sees it.
const REGISTRY_LOCK_FILE = ".registry.lock";
const REGISTRY_LOCK_STALE_MS = 10_000;
const REGISTRY_LOCK_WAIT_MS = 10_000;

// ---- path jail -------------------------------------------------------

/** Lexical path for a cartridge folder (null when the id is malformed
 *  or would escape the root). Says nothing about symlinks yet. */
export function cartridgePath(id: string): string | null {
  if (!CARTRIDGE_ID_RE.test(id)) return null;
  const dir = resolve(CARTRIDGE_ROOT, id);
  return dir.startsWith(CARTRIDGE_ROOT + sep) ? dir : null;
}

/** A relative file path inside a cartridge folder, jailed lexically
 *  (null when it escapes or is empty/absolute). */
export function jailedFile(dir: string, rel: string): string | null {
  const clean = rel.replace(/^\/+/, "");
  if (!clean || clean.includes("\0") || clean.split("/").includes("..")) {
    return null;
  }
  const file = resolve(dir, clean);
  return file.startsWith(dir + sep) ? file : null;
}

async function realRoot(): Promise<string> {
  await mkdir(CARTRIDGE_ROOT, { recursive: true });
  return realpath(CARTRIDGE_ROOT);
}

/** The real cartridge folder: exists, is a directory, is not a
 *  symlink, and really resolves inside the root. Null otherwise. */
export async function cartridgeDir(id: string): Promise<string | null> {
  const dir = cartridgePath(id);
  if (!dir) return null;
  try {
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    const real = await realpath(dir);
    const root = await realRoot();
    return real.startsWith(root + sep) ? real : null;
  } catch {
    return null;
  }
}

/** Real, jailed path for a file inside a cartridge folder. For reads
 *  the file itself must resolve inside; for writes the parent folder
 *  must (the file may not exist yet). */
export async function safeCartridgeFile(
  dir: string,
  rel: string,
  mode: "read" | "write",
): Promise<string | null> {
  const file = jailedFile(dir, rel);
  if (!file) return null;
  try {
    const realDir = await realpath(dir);
    const target = mode === "read" ? file : dirname(file);
    let real: string;
    try {
      real = await realpath(target);
    } catch {
      if (mode === "read") return null;
      real = await realpath(dirname(file));
    }
    return real === realDir || real.startsWith(realDir + sep) ? file : null;
  } catch {
    return null;
  }
}

// ---- atomic file helpers --------------------------------------------

async function atomicWrite(file: string, text: string): Promise<void> {
  const tmp = join(
    dirname(file),
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
}

async function readCapped(file: string): Promise<string | null> {
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size > MAX_CARTRIDGE_FILE_BYTES) return null;
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

// ---- manifests -------------------------------------------------------

function cleanRelative(name: unknown, fallback: string): string {
  if (typeof name !== "string") return fallback;
  const n = name.trim().replace(/^\/+/, "");
  if (!n || n.includes("\0") || n.split("/").includes("..")) return fallback;
  return n.slice(0, 200);
}

function stringField(value: unknown, fallback: string, max: number): string {
  if (typeof value !== "string") return fallback;
  const s = value.trim();
  return s ? s.slice(0, max) : fallback;
}

/** Normalize a raw manifest object (from disk or from an action) into
 *  the store's manifest shape. Identity is always the folder id. */
export function normalizeManifest(
  raw: unknown,
  id: string,
): CartridgeManifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const entryRaw =
    r.entry && typeof r.entry === "object"
      ? (r.entry as Record<string, unknown>)
      : {};
  const permsRaw =
    r.permissions && typeof r.permissions === "object"
      ? (r.permissions as Record<string, unknown>)
      : {};
  const backendRaw =
    r.backend && typeof r.backend === "object"
      ? (r.backend as Record<string, unknown>)
      : null;
  const command = Array.isArray(backendRaw?.command)
    ? backendRaw.command.filter((c): c is string => typeof c === "string").slice(0, 10)
    : [];
  const backend: CartridgeBackend | null =
    backendRaw && command.length > 0
      ? {
          command,
          protocol: stringField(backendRaw.protocol, "json-lines", 40),
        }
      : null;
  const createdAt =
    typeof r.createdAt === "string" && !Number.isNaN(Date.parse(r.createdAt))
      ? new Date(r.createdAt).toISOString()
      : new Date(0).toISOString();
  // The manifest and registry are the store's own files: an entry or
  // state path may never point at them, nor may state share a file
  // with a slot (a save would overwrite the window's own code).
  const reserved = new Set(["manifest.json", "registry.json"]);
  const entry = {
    html: cleanRelative(entryRaw.html, DEFAULT_ENTRY.html),
    css: cleanRelative(entryRaw.css, DEFAULT_ENTRY.css),
    js: cleanRelative(entryRaw.js, DEFAULT_ENTRY.js),
  };
  for (const slot of ["html", "css", "js"] as const) {
    if (reserved.has(entry[slot])) entry[slot] = DEFAULT_ENTRY[slot];
  }
  let state = cleanRelative(r.state, "state.json");
  if (reserved.has(state) || Object.values(entry).includes(state)) {
    state = "state.json";
  }
  return {
    id,
    title: stringField(r.title, id, 80),
    kind: stringField(r.kind, "window", 40),
    version:
      typeof r.version === "number" && Number.isFinite(r.version)
        ? Math.max(1, Math.round(r.version))
        : 1,
    entry,
    state,
    backend,
    permissions: {
      network: permsRaw.network === true,
      backend: permsRaw.backend === true,
    },
    createdBy: stringField(r.createdBy, "agent", 40),
    createdAt,
  };
}

/** A cartridge's manifest as read from its folder. A folder without a
 *  manifest is a legacy Phase 1 cartridge: its manifest is synthesized
 *  from the slot files present. Null when the folder has neither. */
export async function readManifest(
  dir: string,
  id: string,
): Promise<CartridgeManifest | null> {
  const file = await safeCartridgeFile(dir, "manifest.json", "read");
  const text = file ? await readCapped(file) : null;
  if (text) {
    try {
      const parsed = normalizeManifest(JSON.parse(text), id);
      if (parsed) return parsed;
    } catch {
      // A corrupt manifest falls through to the legacy read below.
    }
  }
  // Legacy: no (valid) manifest. Recognize a folder by its slot files.
  const has = async (name: string) => {
    try {
      return (await lstat(join(dir, name))).isFile();
    } catch {
      return false;
    }
  };
  const legacyHtml =
    (await has(LEGACY_ENTRY.html)) || (await has(DEFAULT_ENTRY.html));
  const legacyCss =
    (await has(LEGACY_ENTRY.css)) || (await has(DEFAULT_ENTRY.css));
  const legacyJs = (await has(LEGACY_ENTRY.js)) || (await has(DEFAULT_ENTRY.js));
  if (!legacyHtml && !legacyCss && !legacyJs) return null;
  const useLegacy = await has(LEGACY_ENTRY.html);
  let modified = new Date(0);
  try {
    modified = (await stat(dir)).mtime;
  } catch {}
  return normalizeManifest(
    {
      title: id,
      kind: "window",
      entry: useLegacy ? LEGACY_ENTRY : DEFAULT_ENTRY,
      createdBy: "import",
      createdAt: modified.toISOString(),
    },
    id,
  );
}

// ---- registry --------------------------------------------------------

let registryQueue: Promise<unknown> = Promise.resolve();

/**
 * Take the on-disk registry lock, run `fn`, and release it. The lock file is
 * created exclusively (`wx`): a second process waits, not races. A lock left
 * by a crashed process is broken after REGISTRY_LOCK_STALE_MS, and waiting is
 * bounded so a wedged holder fails loudly instead of hanging forever.
 */
async function withRegistryFileLock<T>(fn: () => Promise<T>): Promise<T> {
  await mkdir(CARTRIDGE_ROOT, { recursive: true });
  const lock = join(CARTRIDGE_ROOT, REGISTRY_LOCK_FILE);
  const started = Date.now();
  for (;;) {
    let handle;
    try {
      handle = await open(lock, "wx");
    } catch (err) {
      if ((err as { code?: string }).code !== "EEXIST") throw err;
      try {
        const st = await stat(lock);
        if (Date.now() - st.mtimeMs > REGISTRY_LOCK_STALE_MS) {
          await rm(lock, { force: true });
          continue;
        }
      } catch {
        // The holder released it between the open and the stat: retry now.
        continue;
      }
      if (Date.now() - started > REGISTRY_LOCK_WAIT_MS) {
        throw new Error("The cartridge registry is busy; try again.");
      }
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 30));
      continue;
    }
    try {
      await handle.writeFile(`${process.pid}\n`);
      return await fn();
    } finally {
      await handle.close().catch(() => {});
      await rm(lock, { force: true }).catch(() => {});
    }
  }
}

/** Serialize registry read-modify-write cycles: one queue per process, one
 *  file lock across processes (the sidecar and any future detached host). */
function withRegistryLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = registryQueue.then(
    () => withRegistryFileLock(fn),
    () => withRegistryFileLock(fn),
  );
  registryQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readRegistry(): Promise<Registry> {
  try {
    const file = join(CARTRIDGE_ROOT, REGISTRY_FILE);
    const st = await stat(file);
    if (!st.isFile() || st.size > MAX_CARTRIDGE_FILE_BYTES) {
      return { version: 1, entries: [] };
    }
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    const entriesRaw =
      parsed && typeof parsed === "object" && Array.isArray((parsed as { entries?: unknown }).entries)
        ? ((parsed as { entries: unknown[] }).entries)
        : [];
    const seen = new Set<string>();
    const entries: RegistryEntry[] = [];
    for (const e of entriesRaw) {
      if (!e || typeof e !== "object") continue;
      const r = e as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : "";
      if (!CARTRIDGE_ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      entries.push({
        id,
        title: stringField(r.title, id, 80),
        kind: stringField(r.kind, "window", 40),
        pinned: r.pinned === true,
        lastOpenedAt:
          typeof r.lastOpenedAt === "string" &&
          !Number.isNaN(Date.parse(r.lastOpenedAt))
            ? new Date(r.lastOpenedAt).toISOString()
            : null,
      });
    }
    return { version: 1, entries };
  } catch {
    return { version: 1, entries: [] };
  }
}

async function writeRegistry(registry: Registry): Promise<void> {
  await mkdir(CARTRIDGE_ROOT, { recursive: true });
  await atomicWrite(
    join(CARTRIDGE_ROOT, REGISTRY_FILE),
    `${JSON.stringify(registry, null, 2)}\n`,
  );
}

/** Reconcile the registry against the folders: entries whose folder is
 *  gone are dropped, folders with no entry are appended (newest folder
 *  first), and title/kind follow the manifest. Returns the reconciled
 *  registry and whether it actually changed. */
function reconcile(
  registry: Registry,
  found: { id: string; manifest: CartridgeManifest; modified: number }[],
): { registry: Registry; changed: boolean } {
  const byId = new Map(found.map((f) => [f.id, f]));
  const entries: RegistryEntry[] = [];
  for (const e of registry.entries) {
    const f = byId.get(e.id);
    if (!f) continue;
    byId.delete(e.id);
    entries.push({
      ...e,
      title: f.manifest.title,
      kind: f.manifest.kind,
    });
  }
  const missing = [...byId.values()].sort((a, b) => b.modified - a.modified);
  for (const f of missing) {
    entries.push({
      id: f.id,
      title: f.manifest.title,
      kind: f.manifest.kind,
      pinned: false,
      lastOpenedAt: null,
    });
  }
  const changed = JSON.stringify(entries) !== JSON.stringify(registry.entries);
  return { registry: { version: 1, entries }, changed };
}

// ---- scanning --------------------------------------------------------

export type ScannedCartridge = {
  id: string;
  manifest: CartridgeManifest;
  files: string[];
  modified: number;
};

/** Every cartridge folder with a usable manifest, no registry involved
 *  (the sidecar's watch poll uses this). Folders whose id starts with
 *  "_" (the scratch slot) are scanned too but kept out of the shelf.
 *  One bad folder never breaks the scan. */
export async function scanCartridgeFolders(): Promise<ScannedCartridge[]> {
  let entries;
  try {
    entries = await readdir(CARTRIDGE_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: ScannedCartridge[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (!CARTRIDGE_ID_RE.test(entry.name)) continue;
    try {
      const dir = await cartridgeDir(entry.name);
      if (!dir) continue;
      const manifest = await readManifest(dir, entry.name);
      if (!manifest) continue;
      const files = (await readdir(dir))
        .filter((f) => !f.startsWith("."))
        .sort();
      const modified = (await stat(dir)).mtimeMs;
      out.push({ id: entry.name, manifest, files, modified });
    } catch {
      // one cartridge's failure is contained here
    }
  }
  return out;
}

/** The shelf: every cartridge, in registry order, with the registry
 *  reconciled to the folders (folders are truth). */
export async function listCartridges(): Promise<CartridgeSummary[]> {
  return withRegistryLock(async () => {
    // Ids starting with "_" are scratch space, not shelf items.
    const found = (await scanCartridgeFolders()).filter(
      (c) => !c.id.startsWith("_"),
    );
    const current = await readRegistry();
    const { registry, changed } = reconcile(current, found);
    if (changed) await writeRegistry(registry);
    const filesById = new Map(found.map((f) => [f.id, f.files]));
    return registry.entries.map((e) => ({
      id: e.id,
      title: e.title,
      kind: e.kind,
      pinned: e.pinned,
      lastOpenedAt: e.lastOpenedAt,
      files: filesById.get(e.id) ?? [],
    }));
  });
}

// ---- read / write ----------------------------------------------------

/** One cartridge: manifest, the three entry slots, its own state, and
 *  its file list. Null when the id is invalid or the folder is gone. */
export async function readCartridge(
  id: string,
): Promise<CartridgePayload | null> {
  const dir = await cartridgeDir(id);
  if (!dir) return null;
  const manifest = await readManifest(dir, id);
  if (!manifest) return null;
  const readSlot = async (rel: string): Promise<string> => {
    const file = await safeCartridgeFile(dir, rel, "read");
    return (file ? await readCapped(file) : null) ?? "";
  };
  const slots = {
    html: await readSlot(manifest.entry.html),
    css: await readSlot(manifest.entry.css),
    js: await readSlot(manifest.entry.js),
  };
  let state: unknown = null;
  const stateFile = await safeCartridgeFile(dir, manifest.state, "read");
  const stateText = stateFile ? await readCapped(stateFile) : null;
  if (stateText) {
    try {
      state = JSON.parse(stateText);
    } catch {
      state = null;
    }
  }
  let files: string[] = [];
  try {
    files = (await readdir(dir)).filter((f) => !f.startsWith(".")).sort();
  } catch {}
  return { id, manifest, slots, state, files };
}

/** Write a cartridge's state atomically (the state bridge's write). */
export async function writeCartridgeState(
  id: string,
  state: unknown,
): Promise<boolean> {
  // Every failure is a quiet false — including the folder/manifest
  // lookups before the write: callers fire this from socket handlers
  // in the shared main+sidecar process, where a rejection is fatal.
  try {
    const dir = await cartridgeDir(id);
    if (!dir) return false;
    const manifest = await readManifest(dir, id);
    if (!manifest) return false;
    const file = await safeCartridgeFile(dir, manifest.state, "write");
    if (!file) return false;
    const text = JSON.stringify(state ?? null);
    if (text.length > MAX_CARTRIDGE_FILE_BYTES) return false;
    await atomicWrite(file, text);
    return true;
  } catch {
    return false;
  }
}

export type WriteCartridgeInput = {
  id?: string;
  title: string;
  kind?: string;
  slots: CartridgeSlots;
  /** undefined keeps the existing state file untouched. */
  state?: unknown;
  pinned?: boolean;
  createdBy?: string;
};

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "window"
  );
}

/** Create or update a cartridge folder: manifest, entry slots, state
 *  (when given), and its registry entry. Returns the cartridge id.
 *  Explicit ids are validated; generated ids are slugified from the
 *  title and made unique. */
export async function writeCartridge(
  input: WriteCartridgeInput,
): Promise<string> {
  const title = input.title.trim().slice(0, 80) || "Untitled window";
  const kindInput = input.kind?.trim().slice(0, 40) ?? "";
  return withRegistryLock(async () => {
    let id = input.id?.trim() ?? "";
    if (id) {
      if (!CARTRIDGE_ID_RE.test(id)) {
        throw new Error(
          "A cartridge id is letters, digits, dashes and underscores (no slashes, no dots).",
        );
      }
    } else {
      const base = slugify(title);
      id = base;
      for (let n = 2; ; n++) {
        try {
          await lstat(join(CARTRIDGE_ROOT, id));
          id = `${base}-${n}`;
        } catch {
          break;
        }
      }
    }
    const dir = cartridgePath(id);
    if (!dir) throw new Error("That cartridge id isn't allowed.");
    await mkdir(dir, { recursive: true });
    const realDir = await cartridgeDir(id);
    if (!realDir) {
      throw new Error(
        "That cartridge folder can't be used (it is a link or escapes the cartridge root).",
      );
    }
    const existing = await readManifest(realDir, id);
    const manifest: CartridgeManifest = {
      ...normalizeManifest(
        {
          title,
          kind: kindInput || existing?.kind || "window",
          version: existing ? existing.version + 1 : 1,
          entry: existing?.entry ?? DEFAULT_ENTRY,
          state: existing?.state ?? "state.json",
          backend: existing?.backend ?? null,
          permissions: existing?.permissions ?? {
            network: false,
            backend: false,
          },
          createdBy: existing?.createdBy ?? input.createdBy ?? "agent",
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        },
        id,
      )!,
      title,
      kind: kindInput || existing?.kind || "window",
    };
    for (const [slot, rel] of Object.entries(manifest.entry) as [
      keyof CartridgeEntry,
      string,
    ][]) {
      const code = input.slots[slot] ?? "";
      if (code.length > MAX_CARTRIDGE_FILE_BYTES) {
        throw new Error(`The ${slot} slot is too big for a cartridge file.`);
      }
      const file = await safeCartridgeFile(realDir, rel, "write");
      if (!file) throw new Error(`The ${slot} entry path isn't allowed.`);
      await atomicWrite(file, code);
    }
    if (input.state !== undefined) {
      const stateFile = await safeCartridgeFile(realDir, manifest.state, "write");
      if (!stateFile) throw new Error("The state path isn't allowed.");
      await atomicWrite(stateFile, JSON.stringify(input.state ?? null));
    }
    await atomicWrite(
      join(realDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    const registry = await readRegistry();
    const entry = registry.entries.find((e) => e.id === id);
    if (id.startsWith("_")) {
      // Scratch space has no shelf entry.
    } else if (entry) {
      entry.title = title;
      entry.kind = manifest.kind;
      if (input.pinned !== undefined) entry.pinned = input.pinned;
    } else {
      registry.entries.unshift({
        id,
        title,
        kind: manifest.kind,
        pinned: input.pinned === true,
        lastOpenedAt: null,
      });
    }
    await writeRegistry(registry);
    return id;
  });
}

/** Delete a cartridge folder and its registry entry. */
export async function deleteCartridge(id: string): Promise<boolean> {
  const dir = await cartridgeDir(id);
  if (!dir) return false;
  return withRegistryLock(async () => {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      return false;
    }
    const registry = await readRegistry();
    registry.entries = registry.entries.filter((e) => e.id !== id);
    await writeRegistry(registry);
    return true;
  });
}

/** Pin or unpin a cartridge on the shelf (the dock view's future
 *  source of truth; the dock itself is not migrated yet). */
export async function pinCartridge(
  id: string,
  pinned: boolean,
): Promise<boolean> {
  if (id.startsWith("_")) return false; // scratch is not on the shelf
  if (!(await cartridgeDir(id))) return false;
  return withRegistryLock(async () => {
    const registry = await readRegistry();
    const entry = registry.entries.find((e) => e.id === id);
    if (!entry) {
      const payload = await readCartridge(id);
      if (!payload) return false;
      registry.entries.push({
        id,
        title: payload.manifest.title,
        kind: payload.manifest.kind,
        pinned,
        lastOpenedAt: null,
      });
    } else {
      entry.pinned = pinned;
    }
    await writeRegistry(registry);
    return true;
  });
}

/** Mark a cartridge as just opened (best-effort, registry only). */
export async function touchCartridge(id: string): Promise<void> {
  if (!(await cartridgeDir(id))) return;
  await withRegistryLock(async () => {
    const registry = await readRegistry();
    const entry = registry.entries.find((e) => e.id === id);
    if (!entry) return;
    entry.lastOpenedAt = new Date().toISOString();
    await writeRegistry(registry);
  });
}
