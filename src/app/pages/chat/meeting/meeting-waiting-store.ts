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
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { declineAsk, getWaiting, letIn, letInAll, type LetInResult, type WaitingPerson } from '@/app/data/meeting-service';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { CALL_PEOPLE_MAX } from '@/lib/calls/call-config';
import { ALL_IN_CHAT_CALL_FULL, MEETING_COPY, cantJoinText, inChatCallFullText } from './meeting-copy';
import { meetingInfoChanged } from './use-meeting-info';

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
  /** Reads started, so only the newest read's result is applied. */
  seq: number;
  /** Reads in flight: a poll tick never starts another while one is out, so a slow link is never starved by newer reads. */
  inflight: number;
  pollers: number;
  /** Mounted readers (useMeetingWaiting), polling or not: the entry goes when the last one unmounts. */
  readers: number;
  timer: ReturnType<typeof setInterval> | null;
  announced: Set<string>;
}

const EMPTY: WaitingState = { people: [], notices: [], busy: new Set(), allBusy: false };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** A hidden tab makes no requests: press follow-up reads wait for polling to resume. */
const visibleNow = () => document.visibilityState === 'visible';

/** Someone was let in: the title's member count (P1952), and the chat list (a hidden tab's refetches when it is shown). */
function announceAdmitted(id: string, onAdmitted?: () => void): void {
  meetingInfoChanged(id);
  if (visibleNow()) onAdmitted?.();
}

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) {
    e = { state: EMPTY, action: 0, seq: 0, inflight: 0, pollers: 0, readers: 0, timer: null, announced: new Set() };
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

/**
 * Reads the list now. A read is applied only if it is the newest read started for the meeting and no press happened since
 * it started (an older, slower read never rolls the list back); a failed read keeps what is shown.
 */
export async function refreshWaiting(id: string): Promise<void> {
  const e = entry(id);
  const at = e.action;
  e.seq += 1;
  const mine = e.seq;
  let people: WaitingPerson[];
  e.inflight += 1;
  try {
    people = await getWaiting(id);
  } catch {
    return; // the next read tries again
  } finally {
    e.inflight -= 1;
  }
  const now = entries.get(id);
  if (!now || now !== e || now.action !== at || now.seq !== mine) return;
  const present = new Set(people.map((p) => p.profileId));
  for (const pid of e.announced) if (!present.has(pid)) e.announced.delete(pid);
  set(id, { people });
}

function startPolling(id: string) {
  const e = entry(id);
  e.pollers += 1;
  if (e.timer) return;
  void refreshWaiting(id);
  // A tick waits while a read is out (/finish round 3, Codex): with reads slower than the tick, every result would be older than
  // the next read started and be dropped, and the host would never see a knock.
  e.timer = setInterval(() => {
    if (e.inflight === 0) void refreshWaiting(id);
  }, WAITING_POLL_MS);
}

function stopPolling(id: string) {
  const e = entry(id);
  e.pollers = Math.max(0, e.pollers - 1);
  if (e.pollers > 0 || !e.timer) return;
  clearInterval(e.timer);
  e.timer = null;
  forgetIfUnread(id, e); // a reader's two effects clean up in either order
}

function forgetIfUnread(id: string, e: Entry) {
  if (e.readers > 0 || e.pollers > 0 || e.timer || entries.get(id) !== e) return;
  entries.delete(id); // reads and presses in flight hold the old entry and drop their results
  emit();
}

function addReader(id: string) {
  entry(id).readers += 1;
}

/** The last mounted reader went: nobody shows this list, so it is forgotten and the next open starts empty, as the P1748 bar
 *  did (/finish rounds 4 and 5). A pause for a hidden tab stops polling but keeps the reader, so it never forgets. */
function dropReader(id: string) {
  const e = entries.get(id);
  if (!e) return;
  e.readers = Math.max(0, e.readers - 1);
  forgetIfUnread(id, e);
}

/** One person's Admit (P1748's Let in). `onAdmitted` runs after an 'ok' (the meeting's derived title changes). */
export async function admitPerson(id: string, person: WaitingPerson, onAdmitted?: () => void, callFull: () => boolean = () => false): Promise<PressResult> {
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
  if (entries.get(id) !== e) return result; // hosting ended meanwhile: nothing here to update
  if (result === 'ok') {
    drop(id, person.profileId);
    if (callFull()) set(id, { notices: [inChatCallFullText(person.name)] });
    announceAdmitted(id, onAdmitted);
  } else if (result === 'blocked') {
    drop(id, person.profileId);
    // Added to the notices already shown: two overlapping refusals both stay visible (/finish round 5, Codex).
    const line = cantJoinText(person.name);
    set(id, { notices: [...e.state.notices.filter((n) => n !== line), line] }); // i18n-ignore: the same person refused twice
  } else if (result === 'gone') {
    drop(id, person.profileId); // no longer waiting: cancelled, or let in or denied elsewhere
  } else {
    set(id, { notices: [MEETING_COPY.letInFailed] });
  }
  e.action += 1;
  setBusy(id, person.profileId, false);
  if (result === 'gone' && visibleNow()) void refreshWaiting(id);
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
    if (entries.get(id) !== e) return 'ok';
    drop(id, person.profileId);
  } catch {
    if (entries.get(id) !== e) return 'failed';
    ok = false;
    set(id, { notices: [MEETING_COPY.letInFailed] });
  }
  e.action += 1;
  setBusy(id, person.profileId, false);
  return ok ? 'ok' : 'failed';
}

/**
 * Admit all: one server batch (`circle_let_in_all`) in list order, through the server's locks. A failed request rolls the batch back and says so once; every other
 * refusal is collected, one line each.
 */
export async function admitEveryone(id: string, onAdmitted?: () => void, callFull: () => boolean = () => false): Promise<void> {
  const e = entry(id);
  if (e.state.allBusy || e.state.busy.size > 0) return;
  e.action += 1;
  set(id, { allBusy: true, notices: [] });
  const people = [...e.state.people];
  const notices: string[] = [];
  let admitted = false;
  let failed = false;
  try {
    const results = await letInAll(id, people.map((p) => p.profileId));
    if (entries.get(id) !== e) return;
    for (const { profile, result } of results) {
      const person = people.find((p) => p.profileId === profile);
      if (result === 'ok') {
        admitted = true;
        drop(id, profile);
      } else if (result === 'blocked') {
        drop(id, profile);
        notices.push(cantJoinText(person?.name ?? null));
      } else if (result === 'gone') {
        drop(id, profile);
      } else {
        failed = true;
      }
    }
    if (failed) notices.push(MEETING_COPY.letInFailed);
    if (admitted && callFull()) notices.unshift(ALL_IN_CHAT_CALL_FULL);
  } catch {
    if (entries.get(id) !== e) return;
    notices.push(MEETING_COPY.letInFailed);
  }
  e.action += 1;
  set(id, { allBusy: false, notices });
  if (admitted) announceAdmitted(id, onAdmitted);
  if (visibleNow()) void refreshWaiting(id);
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

/**
 * The host's meeting call ended: forget the announced people, so a stale knock never pops up or chimes in the next call.
 * With no other reader left it also forgets the list and notices (reads in flight are dropped); while another reader (the
 * chat's own bar) still polls, the list and notices stay, since both read the same list. Not for a paused poll (a hidden tab): that keeps its list.
 */
export function clearMeetingWaiting(id: string): void {
  const e = entries.get(id);
  if (!e) return;
  e.announced.clear();
  // Another mounted reader (the chat's own bar, polling or paused in a hidden tab) still shows this list: it goes when the
  // last reader unmounts (dropReader). /finish round 7, Gemini: a paused bar's notices survive a call that ends while hidden.
  if (e.readers > 0 || e.pollers > 0 || e.timer) return;
  entries.delete(id); // reads and presses in flight hold the old entry and drop their results
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** P1892: no free place in this chat's call: as this tab sees it when it is in the call, else as the server last counted. */
export function callIsFull(ctx: CallContextValue | null, conversationId: string | null): boolean {
  if (!ctx || !conversationId) return false;
  const here = ctx.conversationId === conversationId && ctx.call.status === 'in-call';
  const people = here ? ctx.call.tiles.length : ctx.running.get(conversationId)?.people ?? 0;
  return people >= CALL_PEOPLE_MAX;
}

/**
 * The meeting's waiting list. `poll`: this reader wants the list kept current now (the caller has checked it is the host
 * and that it may read). Several readers with `poll` share one interval.
 */
export function useMeetingWaiting(conversationId: string | null, poll: boolean) {
  const state = useSyncExternalStore(subscribe, () => (conversationId ? entries.get(conversationId)?.state ?? EMPTY : EMPTY), () => EMPTY);
  // Asked once the press has been answered, not when it was made: people come and go meanwhile.
  const call = useRef<CallContextValue | null>(null);
  call.current = useRoomCall();
  const callFull = useCallback(() => callIsFull(call.current, conversationId), [conversationId]);
  useEffect(() => {
    if (!conversationId) return;
    addReader(conversationId);
    return () => dropReader(conversationId);
  }, [conversationId]);
  useEffect(() => {
    if (!conversationId || !poll) return;
    startPolling(conversationId);
    return () => stopPolling(conversationId);
  }, [conversationId, poll]);
  const admit = useCallback(
    (p: WaitingPerson, onAdmitted?: () => void) => (conversationId ? admitPerson(conversationId, p, onAdmitted, callFull) : Promise.resolve<PressResult>('busy')),
    [conversationId, callFull],
  );
  const deny = useCallback((p: WaitingPerson) => (conversationId ? denyPerson(conversationId, p) : Promise.resolve('busy' as const)), [conversationId]);
  const admitAll = useCallback((onAdmitted?: () => void) => (conversationId ? admitEveryone(conversationId, onAdmitted, callFull) : Promise.resolve()), [conversationId, callFull]);
  const clearNotices = useCallback(() => { if (conversationId) clearWaitingNotices(conversationId); }, [conversationId]);
  const refresh = useCallback(() => (conversationId ? refreshWaiting(conversationId) : Promise.resolve()), [conversationId]);
  return { ...state, admit, deny, admitAll, clearNotices, refresh };
}

/** Tests only. */
export function resetMeetingWaitingStore(): void {
  for (const e of entries.values()) if (e.timer) clearInterval(e.timer);
  entries.clear();
}
