// Standalone replacement for the small slice of `@hatch/space-sdk` this
// app actually uses.
//
// The app was built as a Muse Space, where the SDK supplied the action
// definitions, the per-invocation context (`ctx`), and the client RPC.
// Outside Muse there is no SDK: this module re-implements that contract
// surface in plain TypeScript so `server/src/actions.ts` keeps its
// prompts, schemas, and logic untouched — only its import line changes.
// Nothing here talks to Muse; the harness seam (see `./seam.ts`) is what
// provides the live services behind `ctx`.

import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { z } from "zod";

export { z };

/** A loose JSON value, used for streaming `ctx.emit` frames. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const ACTION_BRAND = "@hatch/space-sdk/action/v1" as const;
export const INFERENCE_SCHEMA_ERROR_BRAND =
  "@hatch/space-sdk/InferenceSchemaError/v1" as const;
export const PRIVILEGED_CONTRACT_BRAND =
  "@hatch/space-sdk/privileged-contract/v1" as const;
export const PRIVILEGED_HANDLERS_FORMAT =
  "hatch-space-privileged-handlers-v1" as const;

/**
 * Thrown when a model's structured response does not satisfy the Zod
 * schema passed to `inference.complete()`. Prefer the static type guard
 * `InferenceSchemaError.is(e)` over `instanceof`.
 */
export class InferenceSchemaError extends Error {
  readonly __brand: typeof INFERENCE_SCHEMA_ERROR_BRAND =
    INFERENCE_SCHEMA_ERROR_BRAND;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(issues: readonly z.core.$ZodIssue[]) {
    super(
      `Model output did not match the expected schema: ${issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    );
    this.name = "InferenceSchemaError";
    this.issues = issues;
  }

  static is(value: unknown): value is InferenceSchemaError {
    return (
      value instanceof InferenceSchemaError ||
      (typeof value === "object" &&
        value !== null &&
        (value as { __brand?: unknown }).__brand ===
          INFERENCE_SCHEMA_ERROR_BRAND)
    );
  }
}

export interface InferenceImageInput {
  readonly dataBase64: string;
  readonly mimeType?: "image/jpeg" | "image/png";
  readonly filename?: string;
  readonly caption?: string;
}

export interface InferenceCompleteOptions<
  T extends z.ZodType = z.ZodType,
> {
  /** Zod schema the model output is validated against. Required. */
  readonly schema: T;
  readonly timeout_secs?: number;
  readonly system?: string;
  readonly images?: readonly InferenceImageInput[];
}

export interface InferenceClient {
  /**
   * Direct completion for bounded model-only work, with optional
   * JPEG/PNG image attachments. The Zod `schema` is required; the
   * response is validated against it before being returned, and a
   * validation failure throws `InferenceSchemaError`.
   */
  complete<T extends z.ZodType>(
    prompt: string,
    options: InferenceCompleteOptions<T>,
  ): Promise<z.infer<T>>;
}

/** One web-search hit, shaped the way the actions consume it. */
export interface WebSearchResultItem {
  readonly title: string;
  readonly url: string | null;
  readonly source: string | null;
  readonly snippet: string | null;
  readonly published_at: string | null;
  readonly last_updated_raw: string | null;
  readonly favicon_url: string | null;
  readonly rank: number;
  readonly is_index_page: boolean;
}

export interface WebSearchResponse {
  readonly content: {
    readonly summary: string;
    readonly vertical: string;
    readonly results: readonly WebSearchResultItem[];
    readonly sources: readonly { title: string; url: string }[];
  };
}

export interface SpaceToolClient {
  /** A general web search. Returns results with verbatim URLs. */
  web_search(
    query: string,
    options?: { timeout_secs?: number },
  ): Promise<WebSearchResponse>;
}

export type BlobPutData = string | ArrayBuffer | ArrayBufferView | Blob;

export interface BlobPutOptions {
  readonly contentType?: string;
  readonly public?: boolean;
}

export interface BlobUrlOptions {
  readonly expiresInSeconds?: number;
  readonly public?: boolean;
}

export interface BlobMetadata {
  readonly key: string;
  readonly contentType: string;
  readonly size: number;
  readonly sizeBytes: number;
  readonly etag: string;
  readonly visibility: "private" | "public";
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly public: boolean;
}

export interface BlobClient {
  put(
    key: string,
    data: BlobPutData,
    options?: BlobPutOptions,
  ): Promise<void>;
  getUrl(key: string, options?: BlobUrlOptions): Promise<string>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<BlobMetadata | null>;
  list(prefix?: string): Promise<BlobMetadata[]>;
}

/**
 * Portable typed Drizzle surface — the conservative subset the app
 * uses. `batch` covers simple atomic multi-statement write sets.
 */
export type SpaceDb<
  TSchema extends Record<string, unknown> = Record<string, never>,
> = Pick<
  LibSQLDatabase<TSchema>,
  "select" | "insert" | "update" | "delete" | "run" | "all" | "get" | "batch"
>;

/** Per-invocation typed DB accessor. */
export type SpaceDbAccessor = <
  TSchema extends Record<string, unknown> = Record<string, never>,
>() => SpaceDb<TSchema>;

export interface PrivilegedContract<
  Name extends string = string,
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> {
  readonly __brand: typeof PRIVILEGED_CONTRACT_BRAND;
  readonly name: Name;
  readonly request: Req;
  readonly response: Res;
  readonly capabilities?: readonly string[];
  readonly timeoutMs?: number;
}

export type PrivilegedContractSpec<
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> = {
  readonly request: Req;
  readonly response: Res;
  readonly capabilities?: readonly string[];
  readonly timeoutMs?: number;
};

export type PrivilegedContractsFor<
  Specs extends Record<string, PrivilegedContractSpec>,
> = {
  readonly [Name in keyof Specs & string]: PrivilegedContract<
    Name,
    Specs[Name]["request"],
    Specs[Name]["response"]
  >;
};

export type PrivilegedRequest<C extends PrivilegedContract> = z.infer<
  C["request"]
>;
export type PrivilegedResponse<C extends PrivilegedContract> = z.infer<
  C["response"]
>;

export interface PrivilegedExecutor {
  executePrivileged<C extends PrivilegedContract>(
    contract: C,
    args: PrivilegedRequest<C>,
  ): Promise<PrivilegedResponse<C>>;
}

export type PrivilegedHandler<C extends PrivilegedContract = PrivilegedContract> =
  (
    args: PrivilegedRequest<C>,
  ) => Promise<PrivilegedResponse<C>> | PrivilegedResponse<C>;

export type PrivilegedHandlersFor<
  Contracts extends Record<string, PrivilegedContract>,
> = {
  readonly [Name in keyof Contracts]?: PrivilegedHandler<Contracts[Name]>;
};

export interface PrivilegedHandlerEntry<
  C extends PrivilegedContract = PrivilegedContract,
> {
  readonly contract: C;
  readonly handler: PrivilegedHandler<C>;
}

export interface PrivilegedHandlers {
  readonly format: typeof PRIVILEGED_HANDLERS_FORMAT;
  readonly entries: readonly PrivilegedHandlerEntry[];
}

export function definePrivilegedContracts<
  const Specs extends Record<string, PrivilegedContractSpec>,
>(specs: Specs): PrivilegedContractsFor<Specs> {
  const out = {} as Record<string, PrivilegedContract>;
  for (const [name, spec] of Object.entries(specs)) {
    out[name] = {
      __brand: PRIVILEGED_CONTRACT_BRAND,
      name,
      request: spec.request,
      response: spec.response,
      capabilities: spec.capabilities,
      timeoutMs: spec.timeoutMs,
    };
  }
  return out as PrivilegedContractsFor<Specs>;
}

export function definePrivilegedHandlers<
  const Contracts extends Record<string, PrivilegedContract>,
>(
  contracts: Contracts,
  handlers: PrivilegedHandlersFor<Contracts>,
): PrivilegedHandlers {
  const entries: PrivilegedHandlerEntry[] = [];
  for (const [name, contract] of Object.entries(contracts)) {
    const handler = (
      handlers as Record<string, PrivilegedHandler | undefined>
    )[name];
    if (handler) entries.push({ contract, handler });
  }
  return { format: PRIVILEGED_HANDLERS_FORMAT, entries };
}

/**
 * Per-invocation context passed to every action handler. Same shape
 * the Space actions were written against; the standalone server
 * (see `./ctx.ts`) builds one per request.
 */
/**
 * Harness-provided wording about the runtime the app runs on.
 *
 * The standalone ctx (`server/src/ctx.ts`) sets it from the seam
 * (`server/src/seam.ts`); the Muse Space ctx does not provide it, so
 * shared code falls back to the Space wording when it is absent.
 * That fallback is what keeps the prompt one-to-one: the Space keeps
 * its existing wording, the standalone server gets its own.
 */
export interface RuntimeDescription {
  /** The "WHAT THE PLATFORM IS" paragraph for this harness. */
  readonly platformParagraph: string;
  /** How spoken replies are voiced, e.g. "the configured text-to-speech voice". */
  readonly voice: string;
}

export interface Ctx extends PrivilegedExecutor {
  readonly slug: string;
  readonly invocationId: string;
  readonly spaceDir: string;
  readonly db: SpaceDbAccessor;
  readonly blobs: BlobClient;
  readonly inference: InferenceClient;
  readonly tool: SpaceToolClient;
  /** Emit a streaming frame. No-op on non-streaming actions. */
  emit(data: JsonValue): void;
  /**
   * Harness-provided runtime description (see `RuntimeDescription`).
   * Standalone only: set from the seam by `server/src/ctx.ts`.
   * Absent in a Muse Space — shared code falls back to Space wording.
   */
  readonly runtime?: RuntimeDescription;
  /**
   * Signal clients to refetch query data after a mutation. In the
   * standalone app this is a no-op: the client invalidates its own
   * queries explicitly after every mutation (see `client/src/App.tsx`).
   */
  invalidateQueries(invalidation?: unknown): void;
  /**
   * Background agent tasks (Muse-only). Not available standalone:
   * every method throws. The app's actions never call it.
   */
  readonly agent: {
    spawnTask(message: string, options?: unknown): Promise<unknown>;
    send(message: string, options?: unknown): Promise<unknown>;
    status(taskId: string): Promise<unknown>;
  };
}

export interface ActionDefinition<
  TCtx extends PrivilegedExecutor = Ctx,
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> {
  readonly __brand: typeof ACTION_BRAND;
  readonly request: Req;
  readonly response: Res;
  readonly description?: string;
  readonly privileged?: readonly PrivilegedContract[];
  readonly handler: (ctx: TCtx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}

export type ActionFactoryInput<
  TCtx extends PrivilegedExecutor,
  Req extends z.ZodType,
  Res extends z.ZodType,
> = {
  request: Req;
  response: Res;
  /** One sentence telling the user's agent what the action does. */
  description?: string;
  privileged?: readonly PrivilegedContract[];
  handler: (ctx: TCtx, args: z.infer<Req>) => Promise<z.infer<Res>>;
};

export function defineAction<
  Req extends z.ZodType,
  Res extends z.ZodType,
>(spec: ActionFactoryInput<Ctx, Req, Res>): ActionDefinition<Ctx, Req, Res> {
  return {
    __brand: ACTION_BRAND,
    request: spec.request,
    response: spec.response,
    description: spec.description,
    privileged: spec.privileged,
    handler: spec.handler,
  };
}

/**
 * The shape every actions module must satisfy. Use as
 * `} satisfies ActionsModule;` to flag stray non-action values
 * without widening the inferred type.
 */
export type ActionsModule = Record<
  string,
  Omit<ActionDefinition<Ctx>, "handler"> & {
    // Loose on purpose (mirrors the SDK): each action's own handler
    // is checked where it is defined, not here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: (ctx: Ctx, args: any) => Promise<any>;
  }
>;

/** Extract the request payload type for a given action. */
export type ActionRequest<A extends { request: z.ZodType }> = z.infer<
  A["request"]
>;

/** Extract the response payload type for a given action. */
export type ActionResponse<A extends { response: z.ZodType }> = z.infer<
  A["response"]
>;
