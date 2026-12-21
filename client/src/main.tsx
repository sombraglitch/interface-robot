import { queryClient } from "./queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { CartridgeMount } from "./cartridge-mount";
import "./host.css";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// Keep `<QueryClientProvider client={queryClient}>` wrapping the app, and
// keep BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The styles in `host.css` select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and
// layout offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
        {/* Phase 1 sidecar test hook: ?cartridge=<id> mounts one. */}
        <CartridgeMount />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);

// Installable-app shell (PWA): register the service worker so
// Chrome offers "Install app" and the app opens standalone.
// Failure is silent — hosts without SW support (or non-"/" scopes)
// just serve the app as a plain page as before.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
  // A new service worker taking control means a new bundle was
  // deployed under this long-lived page: its lazy chunks (xterm,
  // detached surfaces) may no longer exist server-side, leaving a
  // zombie page with dead features. Reload once to the fresh shell
  // instead of limping on the mixed bundle. Firefox can fire
  // controllerchange repeatedly (and again right after each reload),
  // so reloads are throttled across documents: at most one per 10s
  // per tab, never a reload loop.
  const RELOAD_KEY = "ir:sw-reload-at";
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      // The first claim ever (fresh install), not a deploy
      // takeover — this page is already the fresh shell.
      hadController = true;
      return;
    }
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
    } catch {}
    if (Date.now() - last < 10_000) return;
    try {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {}
    window.location.reload();
  });
}
