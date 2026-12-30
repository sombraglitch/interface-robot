// OpenCode approval surface, opened from a Web Push deep link
// (`/?approval=<permissionID>&session=<sessionID>`).
//
// Read-only until the user taps a decision:
//  - Allow once  -> decision "once"
//  - Allow always -> decision "always" (durable project-scoped rule)
//  - Deny         -> decision "reject" (rejects this AND every other pending
//                     permission request in that session, per OpenCode)
// It never auto-approves, never sends a decision from a notification click,
// and shows every server error verbatim.

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export interface ApprovalDeepLink {
  requestId: string | null;
  sessionId: string | null;
}

/** Read the deep link from the URL query: ?approval=<id>&session=<id>. */
export function readApprovalDeepLink(
  search: string = typeof window !== "undefined" ? window.location.search : "",
): ApprovalDeepLink | null {
  const params = new URLSearchParams(search);
  const requestId = params.get("approval");
  const sessionId = params.get("session");
  if (!requestId && !sessionId) return null;
  return { requestId, sessionId };
}

export function OpenCodeApprovalSurface({
  link,
  onClose,
}: {
  link: ApprovalDeepLink;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const approvals = useQuery({
    queryKey: ["opencode-approvals"],
    queryFn: () => api.listOpenCodeApprovals({}),
    refetchInterval: 5000,
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const requests = approvals.data?.requests ?? [];
  const matching = link.requestId
    ? requests.filter((r) => r.id === link.requestId)
    : [];
  const ordered =
    matching.length > 0
      ? [...matching, ...requests.filter((r) => r.id !== link.requestId)]
      : requests;

  const reply = async (
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
  ) => {
    if (busyId) return;
    setBusyId(requestID);
    setFeedback(null);
    setErrorText(null);
    try {
      await api.replyOpenCodePermission({
        sessionID,
        requestID,
        decision,
      });
      setFeedback(
        decision === "once"
          ? "Allowed once — OpenCode continues with this request."
          : decision === "always"
            ? "Allowed always — OpenCode saved the proposed rule and continues."
            : "Denied — OpenCode was told to reject.",
      );
      await queryClient.invalidateQueries({ queryKey: ["opencode-approvals"] });
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : "Couldn't send that decision to OpenCode.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const statusText = approvals.isPending
    ? "Checking pending approvals…"
    : approvals.error
      ? `Couldn't load pending approvals: ${
          approvals.error instanceof Error
            ? approvals.error.message
            : String(approvals.error)
        }`
      : requests.length === 0
        ? link.requestId
          ? `That request (${link.requestId}) is no longer pending.`
          : "No pending approval requests."
        : `${requests.length} pending approval request${requests.length === 1 ? "" : "s"}.`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="OpenCode approvals"
      data-approval-surface
      className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/80 p-3 pt-10"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-base font-semibold">
            OpenCode approvals
          </h2>
          <button
            type="button"
            aria-label="Close approvals"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
          >
            ×
          </button>
        </div>
        <p className="mt-1 text-xs leading-snug text-[var(--dim)]">
          {statusText}
        </p>
        {errorText && (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {errorText}
          </p>
        )}
        {feedback && (
          <p className="mt-2 text-sm text-[var(--accent)]">{feedback}</p>
        )}
        <div className="mt-3 flex flex-col gap-3">
          {ordered.map((req) => (
            <div
              key={req.id}
              data-approval-request={req.id}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3"
            >
              <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                {req.action}
              </p>
              <ul className="mt-1 flex flex-col gap-0.5 font-mono text-[11px] text-[var(--text)]">
                {req.resources.slice(0, 6).map((r, i) => (
                  <li key={i} className="break-words">
                    {r}
                  </li>
                ))}
                {req.resources.length > 6 && (
                  <li className="text-[var(--dim)]">
                    +{req.resources.length - 6} more
                  </li>
                )}
              </ul>
              {req.message && (
                <p className="mt-1 text-xs text-[var(--text)]">
                  {req.message}
                </p>
              )}
              <p className="mt-1 font-mono text-[10px] text-[var(--dim)]">
                request {req.id} · session {req.sessionID}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void reply(req.sessionID, req.id, "once")}
                  className="rounded-lg border border-[var(--accent)] bg-[var(--accent-dim)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Allow once
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void reply(req.sessionID, req.id, "always")}
                  className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Allow always
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void reply(req.sessionID, req.id, "reject")}
                  className="rounded-lg border border-[var(--danger)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] disabled:opacity-50"
                >
                  Deny
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-snug text-[var(--dim)]">
          Nothing is approved automatically. “Allow once” approves only this
          request; “Allow always” saves a durable project-scoped approval rule;
          “Deny” rejects this request and every other pending permission
          request in that session, per OpenCode.
        </p>
      </div>
    </div>
  );
}
