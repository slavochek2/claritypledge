/**
 * @file known-round-roots.ts
 * @description P1767: the chat messages this tab already knows to be listening rounds, so opening one draws the round
 * at once instead of an ordinary thread (its header and reply field) until the message has been read again.
 */
const roots = new Set<string>();

export function markRoundRoot(rootId: string | null | undefined): void {
  if (rootId) roots.add(rootId);
}

export function isKnownRoundRoot(rootId: string): boolean {
  return roots.has(rootId);
}
