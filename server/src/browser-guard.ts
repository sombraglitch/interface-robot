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

export interface BrowserGuardOptions {
  /** This device's own IPs are acceptable Host headers (default true).
   *  The sidecar refuses them (loopback/tailnet hosts only) while still
   *  accepting own-IP origins. */
  ownHosts?: boolean;
  /** Own-IP http origins are acceptable (default true). The terminal
   *  service refuses them: loopback origins only. */
  ownOrigins?: boolean;
  /** *.ts.net hosts, with origins pinned to the addressed host
   *  (default true). The terminal service refuses tailnet outright. */
  tailnet?: boolean;
  /** Also accept a ts.net origin carrying an explicit port (the
   *  sidecar's Serve port 8443) as long as it names the addressed
   *  host. The app/door guard stays portless-only. */
  tailnetOriginPort?: boolean;
}

function guardOrigins(publicPort: number, ownOrigins: boolean): Set<string> {
  return new Set(
    [
      "localhost",
      "127.0.0.1",
      "[::1]",
      ...(ownOrigins ? [...ownIpv4Addresses()] : []),
    ].map((h) => `http://${h}:${publicPort}`),
  );
}

function tailnetName(value: string): string {
  return value
    .replace(/^https?:\/\//, "")
    .replace(/:\d+$/, "")
    .toLowerCase();
}

/** Is this Origin one of ours? Used for CORS reflection (no addressed
 *  host: any ts.net origin that cleared the fetch guard keeps its
 *  headers) and by the sidecar guard (host passed: a ts.net origin
 *  must name it, port included or not). */
export function isAppOrigin(
  origin: string | null,
  addressedHost: string | null,
  publicPort: number,
): origin is string {
  if (!origin) return false;
  if (guardOrigins(publicPort, true).has(origin)) return true;
  if (!/^https:\/\/([a-z0-9-]+\.)+ts\.net(:\d+)?$/i.test(origin)) return false;
  if (addressedHost === null) return true;
  return tailnetName(origin) === tailnetName(addressedHost);
}

export function browserRequestAllowed(
  req: Request,
  publicPort: number,
  opts: BrowserGuardOptions = {},
): boolean {
  const ownHosts = opts.ownHosts ?? true;
  const ownOrigins = opts.ownOrigins ?? true;
  const tailnet = opts.tailnet ?? true;
  const host = req.headers.get("host") ?? "";
  const hostname = host
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  const tailnetHost = tailnet && hostname.endsWith(".ts.net");
  const hostOk =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    (ownHosts && ownIpv4Addresses().has(hostname)) ||
    tailnetHost;
  if (!hostOk) return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  if (guardOrigins(publicPort, ownOrigins).has(origin)) return true;
  if (!tailnetHost) return false;
  if (origin === `https://${hostname}`) return true;
  if (!opts.tailnetOriginPort) return false;
  return /^https:\/\//.test(origin) && tailnetName(origin) === hostname;
}
