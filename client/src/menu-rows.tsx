// The four-tab menu sheet's row pieces: the grouped-list rows
// the control registry renders through (shell, switch, nav,
// action, segmented). Moved verbatim from App.tsx's top
// section (2026-12-14 split).
import { type ReactNode } from "react";

// ---- The four-tab menu sheet's row pieces ----
// The sheet renders from the control registry (registry.ts):
// one home per control, grouped under Controls / Camera /
// Windows / Settings. These are its building blocks — a
// grouped-list row with the label and its current state on the
// left and the control on the right. A row whose availability
// rule isn't met stays visible, dimmed, with the reason where
// its state line would be: nothing hides until the camera is
// on (the owner's call, 2026-12-13).

export function MenuRowShell({
  label,
  sub,
  reason,
  children,
}: {
  label: string;
  sub?: string;
  /** Why this control can't work right now; replaces the sub
   *  line and dims the row. Null/undefined = available. */
  reason?: string | null;
  children?: ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2.5 ${
        reason ? "opacity-55" : ""
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug">{label}</p>
        {reason ? (
          <p className="mt-0.5 text-xs leading-snug text-[var(--pin)]">
            {reason}
          </p>
        ) : sub ? (
          <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
            {sub}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** The sheet's on/off switch: a pill that says its state. */
export function MenuSwitch({
  label,
  on,
  disabled,
  onToggle,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`flex h-8 w-[3.4rem] shrink-0 items-center rounded-full border px-1 transition-colors disabled:opacity-60 ${
        on
          ? "justify-end border-[var(--accent)] bg-[var(--accent-dim)]"
          : "justify-start border-[var(--border)] bg-[var(--bg)]"
      }`}
    >
      <span
        aria-hidden
        className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[9px] font-bold ${
          on
            ? "bg-[var(--accent)] text-black"
            : "bg-[var(--surface-raised)] text-[var(--dim)]"
        }`}
      >
        {on ? "ON" : "OFF"}
      </span>
    </button>
  );
}

/** A navigation row: the whole row is the button, with an
 *  optional count and a chevron. */
export function MenuNavRow({
  label,
  sub,
  count,
  onOpen,
}: {
  label: string;
  sub?: string;
  count?: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onOpen}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium leading-snug">
          {label}
        </span>
        {sub ? (
          <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
            {sub}
          </span>
        ) : null}
      </span>
      {count != null && count > 0 ? (
        <span className="shrink-0 rounded-full border border-[var(--accent-dim)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--accent)]">
          {count}
        </span>
      ) : null}
      <span aria-hidden className="shrink-0 text-base text-[var(--dim)]">
        ›
      </span>
    </button>
  );
}

/** An action row: label/state left, one button right. */
export function MenuActionRow({
  label,
  sub,
  reason,
  buttonLabel,
  buttonAriaLabel,
  danger,
  onAction,
}: {
  label: string;
  sub?: string;
  reason?: string | null;
  buttonLabel: string;
  buttonAriaLabel?: string;
  danger?: boolean;
  onAction: () => void;
}) {
  return (
    <MenuRowShell label={label} sub={sub} reason={reason}>
      <button
        type="button"
        aria-label={buttonAriaLabel ?? label}
        disabled={!!reason}
        onClick={onAction}
        className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm font-medium disabled:opacity-60 ${
          danger
            ? "border-[var(--danger)] text-[var(--danger)]"
            : "border-[var(--border)] bg-[var(--bg)]"
        }`}
      >
        {buttonLabel}
      </button>
    </MenuRowShell>
  );
}

/** A segmented selector row (tracker, dock form): the label
 *  above, the choices as one segmented bar below. */
export function MenuSegmentedRow<T extends string>({
  label,
  sub,
  reason,
  options,
  value,
  onPick,
}: {
  label: string;
  sub?: string;
  reason?: string | null;
  options: { value: T; label: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <div className={`px-3 py-2.5 ${reason ? "opacity-55" : ""}`}>
      <p className="text-sm font-medium leading-snug">{label}</p>
      {reason ? (
        <p className="mt-0.5 text-xs leading-snug text-[var(--pin)]">
          {reason}
        </p>
      ) : sub ? (
        <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
          {sub}
        </p>
      ) : null}
      <div
        role="group"
        aria-label={label}
        className="mt-2 flex overflow-hidden rounded-lg border border-[var(--border)]"
      >
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={value === opt.value}
            aria-label={`${label}: ${opt.label}`}
            disabled={!!reason}
            onClick={() => onPick(opt.value)}
            className={`min-w-0 flex-1 px-1 py-2 text-[13px] disabled:opacity-60 ${
              value === opt.value
                ? "bg-[var(--accent)] font-bold text-black"
                : "bg-[var(--bg)] text-[var(--dim)]"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
