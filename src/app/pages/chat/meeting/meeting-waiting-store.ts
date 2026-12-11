/**
 * @file meeting-waiting-store.ts
 * @description P1825 §3-§5: one waiting list per meeting, shared by everything that shows it (the meeting chat's bar,
 * the call's chip, popup, People panel section, minimised pill and floating window), so a chat open behind the call
 * never reads it a second time or shows a different list.
 *
 * - Reading: one interval per meeting while at least one reader asks for it (`poll: true`); each reader decides when it
 *   may read (host only; tab in front, or the floating window open). There is no push (P1748).
 * - Stale reads: every press bumps a counter before and after it runs; a read that started before a press finished is
 *   dropped, so it never undoes that press's result (P1748 round 14 had this on the guest page only; the host needs it too).
 * - Notices: refusals and failures are kept on the meeting, not on a row: a refused person drops off the list (the server
 *   declines a blocked ask), so a row-level notice would vanish with the row (spec Solution 4).
 * - Announced: the people a popup has already been shown for. A person who leaves the list (cancels) is forgotten, so
 *   asking again counts as new (spec Solution 3).
 * In memory only; nothing persists past the page.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { declineAsk, getWaiting, letIn, type LetInResult, type WaitingPerson } from '@/app/data/meeting-service';
import { MEETING_COPY, cantJoinText } from './meeting-copy';

export const WAITING_POLL_MS = 4000;

export interface WaitingState {
  people: readonly WaitingPerson[];
  notices: readonly string[];
  /** profileIds with a press in flight. */
  busy: ReadonlySet<string>;
  /** Admit all is running: every Admit and Deny is disabled. */
  allBusy: boolean;
}

/** What one press came to; 'failed' means the request never got an answer (network, server). */
export type PressResult = LetInResult | 'failed' | 'busy';

interface Entry {
  state: WaitingState;
  action: number;
  pollers: number;
  timer: ReturnType<typeof setInterval> | null;
  announced: Set<string>;
}

const EMPTY: WaitingState = { people: [], notices: [], busy: new Set(), allBusy: false };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) {
    e = { state: EMPTY, action: 0, pollers: 0, timer: null, announced: new Set() };
    entries.set(id, e);
  }
  return e;
}

function set(id: string, patch: Partial<WaitingState>) {
  const e = entry(id);
  e.state = { ...e.state, ...patch };
  emit();
}

function drop(id: string, profileId: string) {
  const e = entry(id);
  set(id, { people: e.state.people.filter((p) => p.profileId !== profileId) });
}

function setBusy(id: string, profileId: string, on: boolean) {
  const busy = new Set(entry(id).state.busy);
  if (on) busy.add(profileId);
  else busy.delete(profileId);
  set(id, { busy });
}

/** Reads the list now. A read that started before a press finished is dropped; a failed read keeps what is shown. */
export async function refreshWaiting(id: string): Promise<void> {
  const e = entry(id);
  const at = e.action;
  let people: WaitingPerson[];
  try {
    people = await getWaiting(id);
  } catch {
    return; // the next read tries again
  }
  if (entry(id).action !== at) return;
  const present = new Set(people.map((p) => p.profileId));
  for (const pid of e.announced) if (!present.has(pid)) e.announced.delete(pid);
  set(id, { people });
}

function startPolling(id: string) {
  const e = entry(id);
  e.pollers += 1;
  if (e.timer) return;
  void refreshWaiting(id);
  e.timer = setInterval(() => void refreshWaiting(id), WAITING_POLL_MS);
}

function stopPolling(id: string) {
  const e = entry(id);
  e.pollers = Math.max(0, e.pollers - 1);
  if (e.pollers > 0 || !e.timer) return;
  clearInterval(e.timer);
  e.timer = null;
}

/** One person's Admit (P1748's Let in). `onAdmitted` runs after an 'ok' (the meeting's derived title changes). */
export async function admitPerson(id: string, person: WaitingPerson, onAdmitted?: () => void): Promise<PressResult> {
  const e = entry(id);
  if (e.state.allBusy || e.state.busy.has(person.profileId)) return 'busy';
  e.action += 1;
  setBusy(id, person.profileId, true);
  set(id, { notices: [] });
  let result: PressResult;
  try {
    result = await letIn(id, person.profileId);
  } catch {
    result = 'failed';
  }
  if (result === 'ok') {
    drop(id, person.profileId);
    onAdmitted?.();
  } else if (result === 'blocked') {
    drop(id, person.profileId);
    set(id, { notices: [cantJoinText(person.name)] });
  } else if (result === 'full') {
    set(id, { notices: [MEETING_COPY.full] });
  } else if (result === 'gone') {
    drop(id, person.profileId); // no longer waiting: cancelled, or let in or denied elsewhere
  } else {
    set(id, { notices: [MEETING_COPY.letInFailed] });
  }
  entry(id).action += 1;
  setBusy(id, person.profileId, false);
  if (result === 'gone') void refreshWaiting(id);
  return result;
}

/** One person's Deny (P1748's Decline). */
export async function denyPerson(id: string, person: WaitingPerson): Promise<'ok' | 'failed' | 'busy'> {
  const e = entry(id);
  if (e.state.allBusy || e.state.busy.has(person.profileId)) return 'busy';
  e.action += 1;
  setBusy(id, person.profileId, true);
  set(id, { notices: [] });
  let ok = true;
  try {
    await declineAsk(id, person.profileId);
    drop(id, person.profileId);
  } catch {
    ok = false;
    set(id, { notices: [MEETING_COPY.letInFailed] });
  }
  entry(id).action += 1;
  setBusy(id, person.profileId, false);
  return ok ? 'ok' : 'failed';
}

/**
 * Admit all: one Let in at a time through the server's locks and cap. Stops at the first 'full' ("This meeting is full",
 * once) and at the first request failure; every other refusal is collected, one line each.
 */
export async function admitEveryone(id: string, onAdmitted?: () => void): Promise<void> {
  const e = entry(id);
  if (e.state.allBusy || e.state.busy.size > 0) return;
  e.action += 1;
  set(id, { allBusy: true, notices: [] });
  const notices: string[] = [];
  let admitted = false;
  for (const person of [...e.state.people]) {
    let result: LetInResult | 'failed';
    try {
      result = await letIn(id, person.profileId);
    } catch {
      result = 'failed';
    }
    if (result === 'ok') {
      admitted = true;
      drop(id, person.profileId);
    } else if (result === 'blocked') {
      drop(id, person.profileId);
      notices.push(cantJoinText(person.name));
    } else if (result === 'gone') {
      drop(id, person.profileId);
    } else if (result === 'full') {
      notices.push(MEETING_COPY.full);
      break;
    } else {
      notices.push(MEETING_COPY.letInFailed);
      break;
    }
  }
  entry(id).action += 1;
  set(id, { allBusy: false, notices });
  if (admitted) onAdmitted?.();
  void refreshWaiting(id);
}

export function clearWaitingNotices(id: string): void {
  if (entry(id).state.notices.length) set(id, { notices: [] });
}

/** The people no popup has been shown for yet, now marked as shown. Call only when a popup can actually show (or the
 *  host already sees the list, e.g. People is open), so a knock missed while away still gets its one popup on return. */
export function takeUnannounced(id: string): WaitingPerson[] {
  const e = entry(id);
  const fresh = e.state.people.filter((p) => !e.announced.has(p.profileId));
  for (const p of fresh) e.announced.add(p.profileId);
  return fresh;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/**
 * The meeting's waiting list. `poll`: this reader wants the list kept current now (the caller has checked it is the host
 * and that it may read). Several readers with `poll` share one interval.
 */
export function useMeetingWaiting(conversationId: string | null, poll: boolean) {
  const state = useSyncExternalStore(subscribe, () => (conversationId ? entry(conversationId).state : EMPTY), () => EMPTY);
  useEffect(() => {
    if (!conversationId || !poll) return;
    startPolling(conversationId);
    return () => stopPolling(conversationId);
  }, [conversationId, poll]);
  const admit = useCallback(
    (p: WaitingPerson, onAdmitted?: () => void) => (conversationId ? admitPerson(conversationId, p, onAdmitted) : Promise.resolve<PressResult>('busy')),
    [conversationId],
  );
  const deny = useCallback((p: WaitingPerson) => (conversationId ? denyPerson(conversationId, p) : Promise.resolve('busy' as const)), [conversationId]);
  const admitAll = useCallback((onAdmitted?: () => void) => (conversationId ? admitEveryone(conversationId, onAdmitted) : Promise.resolve()), [conversationId]);
  const clearNotices = useCallback(() => { if (conversationId) clearWaitingNotices(conversationId); }, [conversationId]);
  const refresh = useCallback(() => (conversationId ? refreshWaiting(conversationId) : Promise.resolve()), [conversationId]);
  return { ...state, admit, deny, admitAll, clearNotices, refresh };
}

/** Tests only. */
export function resetMeetingWaitingStore(): void {
  for (const e of entries.values()) if (e.timer) clearInterval(e.timer);
  entries.clear();
}
