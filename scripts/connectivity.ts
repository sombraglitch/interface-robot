// Connectivity probe library: where is this app reachable, and can its
// pieces reach each other? Read-only by construction: HTTP GETs with a
// timeout, interface enumeration, and env parsing. It opens no listener,
// changes no binding, starts no process, and never reads a credential.
//
// The CLI is connectivity-probe.ts; the supervisor status command reuses
// this for reachability.

import { hostname, networkInterfaces } from "node:os";
import { basename, resolve } from "node:path";
import { supervisorDir } from "../server/src/pidfile";

export const PROBE_TIMEOUT_MS = 2500;

export type Reach = {
  url: string;
  reachable: boolean;
  status?: number;
  error?: string;
};

export interface ProbePorts {
  app: number;
  sidecar: number;
  terminal: number;
}

export interface ConnectivityReport {
  host: string;
  platform: string;
  ports: ProbePorts;
  interfaces: { loopback: string[]; device: string[] };
  appUrls: string[];
  note: string;
  reachability: {
    app: Reach;
    sidecar: Reach;
    terminal: Reach;
    brain: Reach | { configured: false };
  };
}

/** The sidecar port convention for the resolved state dir (mirrors
 *  supervisor-contract's sidecarPortForSlotEnv): explicit SIDECAR_PORT
 *  wins; a blue/green basename means a slot dir (or a pointer-resolved
 *  one); otherwise legacy 3002. Env-only probing kept hitting the
 *  legacy sidecar after flips. */
function sidecarConventionPort(): number {
  if (process.env.SIDECAR_PORT) return Number(process.env.SIDECAR_PORT);
  const base = basename(resolve(supervisorDir()));
  if (base === "blue") return Number(process.env.BLUE_SIDECAR_PORT ?? 3012);
  if (base === "green") return Number(process.env.GREEN_SIDECAR_PORT ?? 3022);
  return 3002;
}

export function defaultPorts(): ProbePorts {
  return {
    app: Number(process.env.PORT ?? 3000),
    sidecar: sidecarConventionPort(),
    terminal: Number(process.env.TERMINAL_PORT ?? 3001),
  };
}

/** GET a URL and report only whether something answered (any HTTP status
 *  proves the endpoint is up). Never sends credentials. */
export async function reach(
  url: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<Reach> {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { url, reachable: true, status: res.status };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    return {
      url,
      reachable: false,
      error:
        name === "TimeoutError" || name === "AbortError"
          ? "timed out"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

export function localInterfaces(): { loopback: string[]; device: string[] } {
  const loopback: string[] = [];
  const device: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && addr.address === "127.0.0.1") {
        loopback.push(addr.address);
      } else if (!addr.internal) {
        device.push(addr.address);
      }
    }
  }
  return {
    loopback: [...new Set(loopback)].sort(),
    device: [...new Set(device)].sort(),
  };
}

/** The brain endpoint's origin only, or null when unconfigured. The token
 *  is never read: connectivity does not need it. */
export function brainOrigin(): string | null {
  const raw = (
    process.env.BRAIN_URL ??
    process.env.OPENCODE_SERVICE_URL ??
    ""
  ).trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

export async function probeConnectivity(
  overrides: Partial<ProbePorts> = {},
): Promise<ConnectivityReport> {
  const ports = { ...defaultPorts(), ...overrides };
  const net = localInterfaces();
  const brain = brainOrigin();
  const [app, sidecar, terminal, brainReach] = await Promise.all([
    reach(`http://127.0.0.1:${ports.app}/health`),
    reach(`http://127.0.0.1:${ports.sidecar}/api/health`),
    reach(`http://127.0.0.1:${ports.terminal}/health`),
    brain ? reach(`${brain}/`) : Promise.resolve(null),
  ]);
  return {
    host: hostname(),
    platform: process.platform,
    ports,
    interfaces: net,
    // The servers bind loopback only, so this is the one direct URL. Device
    // addresses are listed above for the tailnet door's reference.
    appUrls: [`http://127.0.0.1:${ports.app}`],
    note:
      "loopback bindings only; the HTTPS tailnet door is deployment-side and not probed here",
    reachability: {
      app,
      sidecar,
      terminal,
      brain: brainReach ?? { configured: false },
    },
  };
}

/** The three local services the supervisor cares about. The brain is
 *  reported but not supervised (it is not this app's process). */
export function coreReachable(report: ConnectivityReport): boolean {
  const { app, sidecar, terminal } = report.reachability;
  return app.reachable && sidecar.reachable && terminal.reachable;
}
