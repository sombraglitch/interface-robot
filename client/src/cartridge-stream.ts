// Cartridge stream resync: what wins when a view reconnects after the
// sidecar stream dropped (sidecar restart, main restart, slot flip)?
//
// The sidecar sends a full `sync` (including its state) the moment a
// stream subscribes. Meanwhile the iframe kept running offline and may
// have posted state edits the parent could not send. The rule, matching
// the existing last-writer-wins broadcast semantics:
//   - local edits made while the socket was down are DIRTY and win:
//     on sync they are pushed back (the sidecar writes + broadcasts);
//   - otherwise the server snapshot is applied into the iframe, so
//     changes other views saved while this one was away catch up.
//
// Pure state machine — no DOM, no sockets — so the policy is unit
// testable; cartridge-mount.tsx wires it to the real socket/iframe.

export class CartridgeStreamSync {
  private hasLocal = false;
  private localState: unknown;
  private dirty = false;

  /** The iframe posted state. `sentNow` = the socket was OPEN and the
   *  send succeeded; anything else leaves the edit dirty for resync. */
  localPosted(state: unknown, sentNow: boolean): void {
    this.hasLocal = true;
    this.localState = state;
    this.dirty = !sentNow;
  }

  /** Another view's broadcast was applied into this iframe. */
  remoteApplied(state: unknown): void {
    this.hasLocal = true;
    this.localState = state;
    this.dirty = false;
  }

  /** The sidecar's connect-time sync arrived: push pending local edits,
   *  or apply the server snapshot. */
  onSync(serverState: unknown): { push: unknown } | { apply: unknown } {
    if (this.dirty && this.hasLocal) {
      this.dirty = false;
      return { push: this.localState };
    }
    this.hasLocal = true;
    this.localState = serverState;
    this.dirty = false;
    return { apply: serverState };
  }
}
