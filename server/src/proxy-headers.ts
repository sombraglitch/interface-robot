// Hop-by-hop headers never forwarded by a local proxy (RFC 9110 §7.6.1):
// they describe one connection, not the message. Shared by the app's
// /sidecar proxy and the blue/green front door.
//
// Host is deliberately NOT here: it is forwarded verbatim so a backend's
// origin guard sees the host the browser actually addressed (a tailnet
// Origin must match it).

export const HOP_HEADERS = [
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
] as const;

/** A copy of `headers` without the hop-by-hop ones. */
export function hopFreeHeaders(headers: Headers): Headers {
  const out = new Headers(headers);
  for (const name of HOP_HEADERS) out.delete(name);
  return out;
}
