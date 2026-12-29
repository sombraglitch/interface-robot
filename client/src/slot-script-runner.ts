// Minimal shared slot-script runner extracted from TabOverlay so the
// canvas overlay and the App-root overlay-widget layer run authored
// scripts the same way: a classic <script> injected in page scope,
// wrapped in an IIFE that hands the script `root` and `api`, staged on a
// per-root window slot so two scripts can never receive each other's
// objects, with api helpers for timers/cleanups, host capability
// invocation (always caller "canvas" — never trusted "user"), and voice.
//
// Callers own the root element, the markup, the error routing, and any
// extra api methods (the canvas adds tracks/body/analyzeMedia/chains;
// widgets need only the base api).

import { invokeCapability as invokeHostCapability } from "./capability-bridge";
import { speakVoice, stopVoice } from "./voice";

export interface SlotScriptApi {
  root: HTMLDivElement;
  every: (ms: number, fn: () => void) => number;
  after: (ms: number, fn: () => void) => number;
  onCleanup: (fn: () => void) => void;
  invokeCapability: (id: unknown, params?: unknown) => Promise<unknown>;
  speak: (text: unknown) => void;
  stopSpeak: () => void;
  __fail: (e: unknown) => void;
}

/** Build the base `api` handed to an authored slot script. Timers and
 *  cleanup callbacks are pushed onto `cleanups` so the caller can tear
 *  them down when the slots change or the root unmounts. */
export function createSlotApi(opts: {
  root: HTMLDivElement;
  cleanups: Array<() => void>;
  onFail: (e: unknown) => void;
}): SlotScriptApi {
  return {
    root: opts.root,
    every: (ms, fn) => {
      const id = window.setInterval(fn, ms);
      opts.cleanups.push(() => window.clearInterval(id));
      return id;
    },
    after: (ms, fn) => {
      const id = window.setTimeout(fn, ms);
      opts.cleanups.push(() => window.clearTimeout(id));
      return id;
    },
    onCleanup: (fn) => {
      opts.cleanups.push(fn);
    },
    // Invoke a registered host capability from a slot script (the same
    // bridge a [data-capability] button uses). Validated by the host.
    invokeCapability: (id: unknown, params?: unknown) => {
      const capabilityId = typeof id === "string" ? id.trim() : "";
      if (!capabilityId) {
        return Promise.resolve({
          ok: false as const,
          error: {
            code: "invalid-params" as const,
            message: "capabilityId is required.",
          },
        });
      }
      const p =
        params && typeof params === "object" && !Array.isArray(params)
          ? (params as Record<string, unknown>)
          : {};
      return invokeHostCapability(capabilityId, p, { caller: "canvas" }) as Promise<unknown>;
    },
    speak: (text: unknown) => {
      speakVoice(String(text ?? ""));
    },
    stopSpeak: () => stopVoice(),
    __fail: (e: unknown) => opts.onFail(e),
  };
}

/** Inject and run `js` against `root`, with `api` exposed. Returns
 *  whether the wrapper started (a syntax error leaves this false while
 *  `js` is non-empty — the caller reports that). */
export function runSlotScript(opts: {
  root: HTMLDivElement;
  js: string;
  stageKey: string;
  api: Record<string, unknown>;
}): { started: boolean } {
  const stage = window as unknown as Record<
    string,
    { root: HTMLDivElement; api: Record<string, unknown>; started: boolean }
  >;
  stage[opts.stageKey] = { root: opts.root, api: opts.api, started: false };
  const scriptEl = document.createElement("script");
  scriptEl.textContent = `(function (root, api) { window.${opts.stageKey}.started = true; try {\n${opts.js}\n} catch (e) { api.__fail(e); } })(window.${opts.stageKey}.root, window.${opts.stageKey}.api);`;
  document.body.appendChild(scriptEl);
  scriptEl.remove();
  return { started: !!stage[opts.stageKey]?.started };
}
