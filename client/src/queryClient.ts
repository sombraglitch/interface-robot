// Standalone TanStack Query client. In the Space this came from the
// SDK (`spaceQueryClient`, a shared singleton with fleet-wide retry
// defaults). Standalone there is one app and one client, so a local
// `new QueryClient(...)` is the right shape. Defaults stay
// conservative: retry 3, no stale time, refetch on window focus.
// The server does not broadcast invalidations (see `ctx.ts`); the
// app invalidates its own queries explicitly after mutations.

import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 3,
      staleTime: 0,
      refetchOnWindowFocus: true,
    },
  },
});
