// Standalone harness UI. The shared Interface Robot client remains unchanged.
(() => {
  const style = document.createElement("style");
  style.textContent = `
    #ir-approval-banner { position:fixed; inset-block-start:12px; inset-inline-end:12px; z-index:2147483647; padding:10px; border:1px solid #8af7a4; border-radius:12px; background:#102016; color:white; font:14px system-ui; }
    #ir-approval-dialog { max-width:min(90vw, 640px); max-height:85vh; border:1px solid #8af7a4; border-radius:12px; background:#102016; color:white; font:14px system-ui; }
    #ir-approval-dialog::backdrop { background:rgba(0,0,0,.65); }
    #ir-approval-description { white-space:pre-wrap; overflow-wrap:anywhere; }
    #ir-approval-dialog pre { max-height:45vh; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; text-align:start; }
    #ir-approval-dialog button, #ir-approval-banner button { margin:4px; padding:10px 14px; border:1px solid #8af7a4; border-radius:8px; background:#193725; color:white; cursor:pointer; }
    #ir-approval-dialog button:focus-visible, #ir-approval-banner button:focus-visible { outline:2px solid var(--v2-border-border-focus, #60a5fa); outline-offset:2px; }
  `;
  const banner = document.createElement("aside");
  banner.id = "ir-approval-banner";
  banner.hidden = true;
  banner.setAttribute("aria-live", "polite");
  const review = document.createElement("button");
  review.textContent = "Review robot approval request";
  banner.append(review);
  const dialog = document.createElement("dialog");
  dialog.id = "ir-approval-dialog";
  dialog.setAttribute("aria-labelledby", "ir-approval-title");
  dialog.innerHTML = `<h2 id="ir-approval-title">Robot requests permission</h2>
    <p id="ir-approval-description" dir="auto"></p><pre id="ir-approval-details" dir="auto"></pre>
    <p id="ir-approval-status" role="status"></p>
    <button type="button" id="ir-approval-deny">Deny</button>
    <button type="button" id="ir-approval-allow">Approve once</button>
    <button type="button" id="ir-approval-close">Close</button>`;
  document.head.append(style);
  document.body.append(banner, dialog);

  const description = dialog.querySelector("#ir-approval-description");
  const details = dialog.querySelector("#ir-approval-details");
  const status = dialog.querySelector("#ir-approval-status");
  const deny = dialog.querySelector("#ir-approval-deny");
  const allow = dialog.querySelector("#ir-approval-allow");
  const close = dialog.querySelector("#ir-approval-close");
  let requests = [];
  let selected;
  let busy = false;
  let lastFocus;

  document.addEventListener("focusin", (event) => {
    if (event.target instanceof HTMLElement && !banner.contains(event.target) && !dialog.contains(event.target)) {
      lastFocus = event.target;
    }
  });

  function updateBanner() {
    const hide = requests.length === 0 && !dialog.open;
    const restore = hide && document.activeElement === review;
    banner.hidden = hide;
    if (restore) {
      const target = lastFocus?.isConnected
        ? lastFocus
        : document.querySelector('[aria-label="Ask about a highlighted rectangle, or give a command"]');
      target?.focus({ preventScroll: true });
    }
  }

  function show(request) {
    selected = request;
    description.textContent = `Your request: ${request.task}\nAction: ${request.action}\nResources: ${request.resources.join(", ")}`;
    details.textContent = JSON.stringify(request.metadata ?? {}, null, 2);
    status.textContent = "";
  }

  review.addEventListener("click", () => {
    if (!requests.length) return;
    show(requests[0]);
    dialog.showModal();
    deny.focus();
  });

  async function reply(decision) {
    if (!selected || busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    try {
      const response = await fetch("/harness/permissions/reply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionID: selected.sessionID, requestID: selected.id, decision }),
      });
      if (!response.ok) throw new Error("The request is no longer available.");
      requests = requests.filter((item) => item.id !== selected.id);
      dialog.close();
      updateBanner();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not send the decision.";
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
    }
  }
  deny.addEventListener("click", () => void reply("reject"));
  allow.addEventListener("click", () => void reply("once"));
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", updateBanner);

  async function refresh() {
    try {
      const response = await fetch("/harness/permissions");
      if (response.ok) {
        requests = await response.json();
        updateBanner();
        if (dialog.open && selected && !requests.some((item) => item.id === selected.id)) {
          status.textContent = "This request is no longer active.";
        }
      }
    } catch {
      // A disconnected app will retry without interrupting the canvas.
    }
    setTimeout(refresh, 1500);
  }
  void refresh();
})();
