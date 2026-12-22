// The main server's only door to cartridge writes.
//
// The cartridge host (the sidecar) owns the folders and `registry.json`.
// Other server code must not import the store's writers directly: that is
// what lets the sidecar move to its own process without two writers racing
// the registry. See docs/cartridge-detachment-audit.md.
//
// The sidecar is loopback by default; SIDECAR_URL is the seam for a future
// detached host on another address.

export interface CartridgeWriteInput {
  id?: string;
  title: string;
  kind?: string;
  slots: { html: string; css: string; js: string };
  state?: unknown;
  pinned?: boolean;
  createdBy?: string;
}

function sidecarUrl(): string {
  const explicit = (process.env.SIDECAR_URL ?? "").trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return `http://127.0.0.1:${process.env.SIDECAR_PORT ?? 3002}`;
}

/** Create or update a cartridge through the sidecar's HTTP API and return
 *  its id. Throws with the sidecar's own message on failure. */
export async function writeCartridgeViaSidecar(
  input: CartridgeWriteInput,
): Promise<string> {
  const res = await fetch(`${sidecarUrl()}/api/cartridges`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => null)) as {
    id?: unknown;
    error?: unknown;
  } | null;
  if (!res.ok) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : `the sidecar answered ${res.status}`,
    );
  }
  if (!body || typeof body.id !== "string") {
    throw new Error("the sidecar returned no cartridge id");
  }
  return body.id;
}
