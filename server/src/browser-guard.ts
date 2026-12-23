// Local browser guard shared by the app server and the front door.
//
// The browser-reachable surfaces (actions, the canvas event stream,
// terminal sockets) reject cross-origin browser requests and non-local
// Host headers. Without this, any website the user visits while the
// server runs could fire-and-forget POSTs at 127.0.0.1:3000 (the request
// executes server-side even though SOP hides the response) - spending
// credits or wiping canvas state. Non-browser clients (curl, the
// harness) send no Origin and pass via the Host check.
//
// One deliberate non-local door: Tailscale Serve (tailnet-only, forwards
// to loopback) serves the app over HTTPS at this machine's MagicDNS name
// (<machine>.<tailnet>.ts.net) for the phone; the Origin check pins the
// browser to the exact https origin of the .ts.net host it addressed, so
// a foreign site's Origin still never matches.
//
// `publicPort` is the port the browser actually addressed - the app's own
// port normally, the front door's stable port when one fronts the app.

import { networkInterfaces } from "node:os";

/** This device's own IPv4 addresses - terminal sockets are accepted from
 *  loopback, from the device itself (the phone browsing its own server
 *  over its LAN address), and from Tailscale CGNAT peers (the RFC 6598
 *  shared range, WireGuard-authenticated tailnet devices - the same
 *  trust class as the Serve door, whose proxy peer is loopback; the fetch
 *  guard has already pinned Host/Origin before upgrade). LAN peers from
 *  other machines stay refused. A terminal socket is remote code
 *  execution by design; see actions/terminal-host.ts. */
export function ownIpv4Addresses(): Set<string> {
  const out = new Set<string>();
  for (const addrs of Object.values(networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && !addr.internal) out.add(addr.address);
    }
  }
  return out;
}

export function isAllowedTerminalPeer(ip: string | undefined): boolean {
  if (!ip) return false;
  const bare = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (
    bare === "127.0.0.1" ||
    bare === "::1" ||
    ownIpv4Addresses().has(bare)
  ) {
    return true;
  }
  // Tailscale CGNAT range (RFC 6598): WireGuard-authenticated
  // tailnet peers only - never LAN peers.
  const parts = bare.split(".");
  if (parts.length === 4 && parts[0] === "100") {
    const second = Number(parts[1]);
    return second >= 64 && second <= 127;
  }
  return false;
}

export function browserRequestAllowed(req: Request, publicPort: number): boolean {
  const host = req.headers.get("host") ?? "";
  const hostname = host
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  const tailnetHost = hostname.endsWith(".ts.net");
  const hostOk =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    ownIpv4Addresses().has(hostname) ||
    tailnetHost;
  if (!hostOk) return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const allowedOrigins = new Set(
    [
      "localhost",
      "127.0.0.1",
      "[::1]",
      ...ownIpv4Addresses(),
    ].map((h) => `http://${h}:${publicPort}`),
  );
  if (allowedOrigins.has(origin)) return true;
  return tailnetHost && origin === `https://${hostname}`;
}
