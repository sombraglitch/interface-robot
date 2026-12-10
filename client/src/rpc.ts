// Typed RPC client, standalone replacement for the Space SDK's
// `createActionClient`. Same wire contract: a proxy that POSTs
// `{action, args}` to `./actions` and returns the typed response.
// Types come straight from `server/src/actions.ts` — no codegen.
// `import type { Actions }` is type-only by design: the client bundle
// never pulls in any server runtime. With `verbatimModuleSyntax: true`,
// dropping `type` is a compile error.

import type { input as ZodInput, ZodType } from "zod";

export class ActionError extends Error {
  readonly status: number;
  readonly issues?: readonly unknown[];

  constructor(message: string, status: number, issues?: readonly unknown[]) {
    super(message);
    this.name = "ActionError";
    this.status = status;
    this.issues = issues;
  }
}

export type ApiRequest<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Parameters<C[K]>[0];

export type ApiResponse<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Awaited<ReturnType<C[K]>>;

type ClientActionShape = {
  request: ZodType;
  response: ZodType;
};

export type ActionResponse<A extends { response: ZodType }> = import("zod").infer<
  A["response"]
>;

export type ActionClient<A extends Record<string, ClientActionShape>> = {
  [K in keyof A]: (
    args: ZodInput<A[K]["request"]>,
  ) => Promise<ActionResponse<A[K]>>;
};

interface ClientOptions {
  /** Override the action endpoint (defaults to `./actions` resolved against `location.href`). */
  endpoint?: string;
  /** Inject a custom fetch (mostly for tests). */
  fetch?: typeof globalThis.fetch;
}

export function createActionClient<
  A extends Record<string, ClientActionShape>,
>(options?: ClientOptions): ActionClient<A> {
  const endpoint = options?.endpoint ?? "./actions";
  const doFetch = options?.fetch ?? globalThis.fetch;
  return new Proxy(
    {},
    {
      get(_target, action: string) {
        if (typeof action !== "string") return undefined;
        return async (args: unknown) => {
          const res = await doFetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action, args }),
          });
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            issues?: unknown[];
          };
          if (!res.ok) {
            throw new ActionError(
              body.error ?? `Action ${action} failed (HTTP ${res.status})`,
              res.status,
              body.issues,
            );
          }
          return body;
        };
      },
    },
  ) as ActionClient<A>;
}
