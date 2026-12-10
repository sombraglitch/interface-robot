// Web-search adapter for `ctx.tool.web_search`. Default provider is
// Brave Search (simple keyed HTTP API); the contract the app needs is
// "query in, results with verbatim URLs out", so another provider can
// replace this file as long as it returns the same shape.
//
// Env: SEARCH_API_KEY (required for live search), SEARCH_PROVIDER
// (default "brave"), SEARCH_API_URL (default Brave's web-search
// endpoint). Without a key: throws a clear error, unless
// IR_STUB_AGENT=1, which returns an empty result set (callers compose
// honestly from that — see `searchWeb` in actions.ts).

import type { SpaceToolClient, WebSearchResponse } from "../sdk-shim";

const MISSING_KEY_MESSAGE =
  "SEARCH_API_KEY is not set — web lookups need a search API key. " +
  "Copy .env.example to .env and set SEARCH_API_KEY, or set " +
  "IR_STUB_AGENT=1 to smoke-test with empty search results. See HARNESS.md.";

type Env = Record<string, string | undefined>;

export function createSearchAdapter(env: Env): SpaceToolClient {
  const apiKey = env.SEARCH_API_KEY;
  if (!apiKey) {
    if (env.IR_STUB_AGENT === "1") {
      return {
        async web_search(): Promise<WebSearchResponse> {
          return {
            content: {
              summary: "stub — no search key",
              vertical: "web",
              results: [],
              sources: [],
            },
          };
        },
      };
    }
    return {
      async web_search(): Promise<never> {
        throw new Error(MISSING_KEY_MESSAGE);
      },
    };
  }

  const provider = env.SEARCH_PROVIDER ?? "brave";
  if (provider !== "brave") {
    return {
      async web_search(): Promise<never> {
        throw new Error(
          `Unknown SEARCH_PROVIDER "${provider}" (supported: brave).`,
        );
      },
    };
  }

  const baseUrl =
    env.SEARCH_API_URL ?? "https://api.search.brave.com/res/v1/web/search";

  return {
    async web_search(
      query: string,
      options?: { timeout_secs?: number },
    ): Promise<WebSearchResponse> {
      const timeoutMs = (options?.timeout_secs ?? 30) * 1000;
      let res: Response;
      try {
        res = await fetch(
          `${baseUrl}?q=${encodeURIComponent(query)}&count=8`,
          {
            headers: {
              accept: "application/json",
              "X-Subscription-Token": apiKey,
            },
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
      } catch (err) {
        throw new Error(
          `Search request failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `Search request failed (HTTP ${res.status}): ${detail.slice(0, 300)}`,
        );
      }
      const data = (await res.json()) as {
        query?: { original?: string };
        web?: {
          results?: {
            title?: string;
            url?: string;
            description?: string;
            page_age?: string;
            meta_url?: { favicon?: string };
          }[];
        };
      };
      const results = (data.web?.results ?? []).map((r, i) => ({
        title: r.title ?? "",
        url: r.url ?? null,
        source: r.url ? new URL(r.url).hostname : null,
        snippet: r.description ?? null,
        published_at: r.page_age ?? null,
        last_updated_raw: null as string | null,
        favicon_url: r.meta_url?.favicon ?? null,
        rank: i,
        is_index_page: false,
      }));
      return {
        content: {
          summary: data.query?.original ?? query,
          vertical: "web",
          results,
          sources: results
            .filter((r) => r.url)
            .map((r) => ({ title: r.title, url: r.url as string })),
        },
      };
    },
  };
}
