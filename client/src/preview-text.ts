// Preview text shaping: raw PTY output in, a bounded plain-text tail
// out. Pure helpers — no DOM, no sockets — so the policy is unit
// testable; preview-terminal.tsx wires them to the live socket.

/** Strip ANSI escapes and control chars (keeping \n and \t), and
 *  normalize CRLF/CR to \n. Mirrors the server-side facts sanitizer's
 *  escape handling. */
export function stripTerminalAnsi(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b[@-_]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

/** Keep only the last `maxChars` of a growing buffer. */
export function tailText(text: string, maxChars = 4000): string {
  return text.length <= maxChars ? text : text.slice(text.length - maxChars);
}

/** Append one decoded PTY chunk to the preview buffer, bounded. */
export function appendTerminalText(
  prev: string,
  chunk: string,
  maxChars = 4000,
): string {
  return tailText(prev + stripTerminalAnsi(chunk), maxChars);
}
