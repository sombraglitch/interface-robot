// Filesystem blob store, replacing the Space's `ctx.blobs`.
// Same put/get-by-key interface; images live under BLOB_DIR
// (default `./data/blobs`, relative to the repo root), keyed the
// same way the app already keys them (`region-crops/<ts>-<rand>.jpg`,
// `scene-frames/...`, `captures/...`). Only the key is stored in SQL.
// `getUrl` returns a document-relative `./blobs/<key>` URL, served
// by the standalone server at `GET /blobs/*`.

import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve, sep } from "node:path";
import type {
  BlobClient,
  BlobMetadata,
  BlobPutData,
  BlobPutOptions,
} from "./sdk-shim";

async function toBuffer(data: BlobPutData): Promise<Buffer> {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(await data.arrayBuffer());
}

export interface FsBlobStore extends BlobClient {
  /** Read raw bytes + content type for serving `GET /blobs/*`. */
  read(
    key: string,
  ): Promise<{ bytes: Buffer; contentType: string } | null>;
}

export function createBlobStore(dir?: string): FsBlobStore {
  const root = resolve(dir ?? process.env.BLOB_DIR ?? "./data/blobs");

  // Resolve a key inside the store; refuse anything that escapes it.
  const at = (key: string): string => {
    const target = resolve(root, key);
    if (target !== root && !target.startsWith(root + sep)) {
      throw new Error(`Refusing blob key that escapes the store: ${key}`);
    }
    return target;
  };

  const readMeta = async (
    key: string,
  ): Promise<{ contentType: string } | null> => {
    try {
      const raw = await readFile(`${at(key)}.meta.json`, "utf8");
      return JSON.parse(raw) as { contentType: string };
    } catch {
      return null;
    }
  };

  return {
    async put(
      key: string,
      data: BlobPutData,
      options?: BlobPutOptions,
    ): Promise<void> {
      const bytes = await toBuffer(data);
      const path = at(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      await writeFile(
        `${path}.meta.json`,
        JSON.stringify({
          contentType: options?.contentType ?? "application/octet-stream",
        }),
      );
    },

    async getUrl(key: string): Promise<string> {
      return `./blobs/${key
        .split("/")
        .map((part) => encodeURIComponent(part))
        .join("/")}`;
    },

    async delete(key: string): Promise<void> {
      await rm(at(key), { force: true });
      await rm(`${at(key)}.meta.json`, { force: true });
    },

    async head(key: string): Promise<BlobMetadata | null> {
      const path = at(key);
      let info;
      try {
        info = await stat(path);
      } catch {
        return null;
      }
      const meta = await readMeta(key);
      const contentType = meta?.contentType ?? "application/octet-stream";
      const etag = createHash("md5")
        .update(`${key}:${info.size}:${info.mtimeMs}`)
        .digest("hex");
      return {
        key,
        contentType,
        size: info.size,
        sizeBytes: info.size,
        etag,
        visibility: "private",
        createdAtMs: info.birthtimeMs,
        updatedAtMs: info.mtimeMs,
        public: false,
      };
    },

    async list(prefix = ""): Promise<BlobMetadata[]> {
      // The app never lists blobs; kept for interface completeness.
      void prefix;
      return [];
    },

    async read(key: string) {
      const path = at(key);
      let bytes: Buffer;
      try {
        bytes = await readFile(path);
      } catch {
        return null;
      }
      const meta = await readMeta(key);
      return {
        bytes,
        contentType: meta?.contentType ?? "application/octet-stream",
      };
    },
  };
}

let store: FsBlobStore | undefined;

/** Process-wide blob store. */
export function getBlobStore(): FsBlobStore {
  if (!store) store = createBlobStore();
  return store;
}
