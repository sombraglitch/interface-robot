// R1 transport spike outcome (capability roadmap): the driver
// transport is OpenCode's STRUCTURED session API, not PTY screen
// scraping. Proven live 2026-12-31 against the loopback service
// (v2.7.0): create session at a location -> prompt -> wait ->
// assistant text parts parse directly as the JSON envelope
// (325 chars, finish=stop), no wrapping/repaint fragility. The
// spike also caught the schema gate earning its keep: the model
// returned avatar color "blue", outside drawColor's enum — the
// envelope zod parse rejects it and the seam fallback answers.
// This module is the transport half of that finding, UNWIRED:
// service discovery/auth is injected (the wiring phase should
// share adapters/opencode.ts's discovery instead of duplicating
// it), and wait semantics are server-side blocking (the core's
// poll loop collapses to one wait + one read per turn).
import type { DriverTransport } from "./driver";

export interface PromptFile {
  uri: string;
  name?: string;
  description?: string;
}

export interface DriverSessionClient {
  createSession(input: {
    title: string;
    directory: string;
    agent?: string;
    /** Fixed id = idempotent reuse (retry-safe per API docs). */
    id?: string;
  }): Promise<string>;
  sendPrompt(
    sessionId: string,
    text: string,
    files?: PromptFile[],
  ): Promise<void>;
  waitIdle(sessionId: string): Promise<void>;
  /** Assistant text turns, newest first (API desc order). */
  assistantTexts(sessionId: string): Promise<string[]>;
  deleteSession?(sessionId: string): Promise<void>;
  /** Adopt-or-create support: find existing sessions by exact
   *  title at a directory (without creating with a client-fixed
   *  id — live spike finding: explicit-id creation consistently
   *  lands in provider.free-limit empty turns; id-less creation
   *  works. Never pass `id` at create for the driver session.) */
  listSessionsByTitle?(
    title: string,
    directory: string,
  ): Promise<string[]>;
}

export interface OpencodeServiceConfig {
  baseUrl: string;
  /** Full Authorization header value (Basic ...). */
  auth: string;
}

export type SessionFetch = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

export function createHttpDriverSessionClient(
  resolveService: () => Promise<OpencodeServiceConfig>,
  fetchFn: SessionFetch = fetch,
): DriverSessionClient {
  async function call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const { baseUrl, auth } = await resolveService();
    const res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: auth,
        ...(body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw new Error(
        `opencode session API ${method} ${path} failed (${res.status}): ${detail}`,
      );
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    async createSession(input) {
      const created = (await call("POST", "/api/session", {
        ...(input.id ? { id: input.id } : {}),
        title: input.title,
        ...(input.agent ? { agent: input.agent } : {}),
        location: { directory: input.directory },
      })) as { data?: { id?: string } };
      const id = created?.data?.id;
      if (!id) throw new Error("opencode session API: create returned no id");
      return id;
    },
    async sendPrompt(sessionId, text, files) {
      await call("POST", `/api/session/${sessionId}/prompt`, {
        text,
        ...(files?.length ? { files } : {}),
      });
    },
    async waitIdle(sessionId) {
      await call("POST", `/api/experimental/session/${sessionId}/wait`, {});
    },
    async assistantTexts(sessionId) {
      const listed = (await call(
        "GET",
        `/api/session/${sessionId}/message?type=assistant&limit=5&order=desc`,
      )) as {
        data?: Array<{
          content?: Array<{ type?: string; text?: string }>;
        }>;
      };
      return (listed?.data ?? []).map((m) =>
        (m.content ?? [])
          .filter((p) => p?.type === "text")
          .map((p) => p.text ?? "")
          .join(""),
      );
    },
    async deleteSession(sessionId) {
      await call("DELETE", `/api/session/${sessionId}`);
    },
    async listSessionsByTitle(title, directory) {
      const listed = (await call(
        "GET",
        `/api/session?search=${encodeURIComponent(title)}&directory=${encodeURIComponent(directory)}`,
      )) as {
        data?: Array<{
          id?: string;
          title?: string;
          location?: { directory?: string };
        }>;
      };
      return (listed?.data ?? [])
        .filter((s) => s.title === title && s.location?.directory === directory)
        .map((s) => s.id)
        .filter((id): id is string => Boolean(id));
    },
  };
}

/** Adapt a structured driver session to the driver core's
 *  transport contract. send() prompts (with optional file
 *  attachments — the sense-pass image path: API `files[]` uri
 *  attachments ride the same prompt); the first readScreen waits
 *  for idle server-side, then reads assistant texts once and
 *  caches the chronological join for later polls. */
export function createSessionDriverTransport(
  client: DriverSessionClient,
  sessionId: string,
  opts: { files?: PromptFile[] } = {},
): DriverTransport {
  let waited = false;
  let cached = "";
  return {
    async send(prompt: string) {
      await client.sendPrompt(sessionId, prompt, opts.files);
      waited = false;
      cached = "";
    },
    async readScreen() {
      if (!waited) {
        await client.waitIdle(sessionId);
        waited = true;
      }
      if (!cached) {
        const texts = await client.assistantTexts(sessionId);
        cached = texts.slice().reverse().join("\n");
        // Wait can return before the agent has even started the
        // turn (prompt still queued): an empty read means "not
        // done yet", so the next poll must wait again.
        if (!cached) waited = false;
      }
      return cached;
    },
  };
}

export async function ensureSessionDriverTransport(
  client: DriverSessionClient,
  input: { title: string; directory: string; agent?: string },
  opts: { files?: PromptFile[] } = {},
): Promise<DriverTransport & { sessionId: string }> {
  const sessionId = await client.createSession(input);
  return { ...createSessionDriverTransport(client, sessionId, opts), sessionId };
}
