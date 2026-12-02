/**
 * @file call-panel-memory.ts
 * @description P1725 UAT 3: the call screen unmounts when it is minimised, and its side panel state went with it, so
 * returning to the call lost an open round panel. The state is kept here, per call (chat + its start), for the life of
 * the page. `beforeRound` is the panel the person had before the listening round opened it (null: the round did not
 * open it), so the round closing can put it back.
 */
export interface CallPanelState {
  chatOpen: boolean;
  activeThreadId: string | null;
  beforeRound: boolean | null;
}

const memory = new Map<string, CallPanelState>();

/** One key per call: the same chat's next call starts with a closed panel. */
export function callPanelKey(conversationId: string, startedAt: string | null | undefined): string {
  return `${conversationId}:${startedAt ?? ''}`;
}

export function recallCallPanel(key: string): CallPanelState | null {
  return memory.get(key) ?? null;
}

export function rememberCallPanel(key: string, state: CallPanelState): void {
  // Only the current call is worth keeping; an earlier call's entry is never read again.
  for (const k of memory.keys()) if (k !== key && k.split(':')[0] === key.split(':')[0]) memory.delete(k);
  memory.set(key, state);
}

/** Tests only. */
export function clearCallPanelMemory(): void {
  memory.clear();
}
