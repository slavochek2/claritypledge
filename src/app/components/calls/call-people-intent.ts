/**
 * @file call-people-intent.ts
 * @description P1825 §5: "open the People panel" as a request. The call screen unmounts when minimised, so a press outside it
 * (the minimised pill, the floating window's chip) leaves a request here; the screen takes it as it mounts, or at once if it
 * is already open. The popup's View and the chip use it too.
 */
let pending = false;
const listeners = new Set<() => void>();

export function requestPeopleOpen(): void {
  pending = true;
  listeners.forEach((l) => l());
}

/** Reads without clearing (a state initialiser must not consume, strict mode runs it twice). */
export function peekPeopleOpen(): boolean {
  return pending;
}

export function consumePeopleOpen(): boolean {
  const was = pending;
  pending = false;
  return was;
}

/** The hosted call ended: a request no call screen took must not open People in a later, unrelated call. */
export function clearPeopleOpen(): void {
  pending = false;
}

export function subscribePeopleOpen(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
