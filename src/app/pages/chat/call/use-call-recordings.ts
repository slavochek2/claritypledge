/**
 * @file use-call-recordings.ts
 * @description P1799 §11: a chat's recordings for its call lines. One read per chat, shared by every call line of that
 * chat (a chat shows many lines; each line picks its own call's recordings). Re-read every 30 s while the page is visible
 * and any recording is still arriving or being combined; a finished, combined list is not polled. A chat no call line shows
 * is forgotten, so a later visit reads it again.
 * P1853: for a recording being joined, also when the join began: once as it starts being joined, then at most once in 5
 * minutes whether or not that worked.
 */
import { useEffect, useState } from 'react';
import { listCallRecordings, readJoinAges, type CallRecordingListing } from '@/app/data/call-recordings';
import { startVisiblePoll } from '@/lib/visible-poll';

const POLL_MS = 30_000;
const JOIN_START_EVERY_MS = 5 * 60_000;

export interface ShownRecording extends CallRecordingListing {
  /** When the join began, by this computer's clock; null when no join runs or its start is not known. */
  joinStartedAt: number | null;
}

interface Entry {
  list: ShownRecording[] | null;
  reading: Promise<void> | null;
  listeners: Set<(l: ShownRecording[]) => void>;
  stopPoll: (() => void) | null;
  joinStartsReadAt: number | null;
  /** The recordings being joined whose start was already asked for; one that is no longer being joined leaves. */
  joinStartsAsked: string[];
}

const entries = new Map<string, Entry>();

/** A recording still waiting for devices or for its combine run. */
export function stillOpen(r: CallRecordingListing): boolean {
  return r.combineState === 'waiting' || r.combineState === 'running' || r.stoppedAt === null;
}

function entryOf(conversationId: string): Entry {
  let e = entries.get(conversationId);
  if (!e) {
    e = { list: null, reading: null, listeners: new Set(), stopPoll: null, joinStartsReadAt: null, joinStartsAsked: [] };
    entries.set(conversationId, e);
  }
  return e;
}

function show(e: Entry, list: ShownRecording[]): void {
  e.list = list;
  e.listeners.forEach((l) => l(list));
}

/** Being joined, with nothing to download yet. */
const isJoining = (r: CallRecordingListing) => r.combineState === 'running' && r.outputs.length === 0;

async function readJoinStarts(e: Entry): Promise<void> {
  if (document.visibilityState === 'hidden') return; // a hidden tab makes no requests; the poll reads once it is shown
  const ids = (e.list ?? []).filter(isJoining).map((r) => r.recordingId);
  const now = Date.now();
  e.joinStartsAsked = e.joinStartsAsked.filter((id) => ids.includes(id));
  const allAsked = e.joinStartsAsked.length === ids.length;
  if (allAsked && (ids.length === 0 || (e.joinStartsReadAt !== null && now - e.joinStartsReadAt < JOIN_START_EVERY_MS))) return;
  e.joinStartsReadAt = now;
  e.joinStartsAsked = ids;
  const ages = await readJoinAges(ids);
  if (!ages || !e.list) return;
  const at = Date.now();
  // The list may be newer than this answer by now: a recording no longer being joined keeps no start.
  show(e, e.list.map((r) => {
    const age = ages.get(r.recordingId);
    return isJoining(r) && age !== undefined ? { ...r, joinStartedAt: at - age } : r;
  }));
}

function read(conversationId: string, e: Entry): Promise<void> {
  e.reading ??= listCallRecordings(conversationId)
    .then((fresh) => {
      if (entries.get(conversationId) !== e) return; // forgotten meanwhile: a later visit reads again
      const known = new Map(e.list?.map((r) => [r.recordingId, r.joinStartedAt]));
      show(e, fresh.map((r) => ({ ...r, joinStartedAt: isJoining(r) ? known.get(r.recordingId) ?? null : null })));
      void readJoinStarts(e);
      const open = fresh.some(stillOpen);
      if (open && !e.stopPoll && e.listeners.size > 0) e.stopPoll = startVisiblePoll(() => { void read(conversationId, e); }, POLL_MS);
      if (!open && e.stopPoll) {
        e.stopPoll();
        e.stopPoll = null;
      }
    })
    .catch(() => undefined) // a failed read leaves the last list; the next poll or mount reads again
    .finally(() => { e.reading = null; });
  return e.reading;
}

/** Reads a shown chat's recordings again now (after a delete). A chat nothing shows has no entry and reads on its next visit. */
export function rereadRecordings(conversationId: string): Promise<void> {
  const e = entries.get(conversationId);
  return e ? read(conversationId, e) : Promise.resolve();
}

/** This call's recordings, oldest first (a call recorded twice lists its parts in order). */
export function useCallRecordings(conversationId: string, callId: string | null): ShownRecording[] {
  const [list, setList] = useState<ShownRecording[]>(() => entries.get(conversationId)?.list ?? []);
  useEffect(() => {
    if (!callId) return;
    const e = entryOf(conversationId);
    e.listeners.add(setList);
    if (e.list) setList(e.list);
    // Always: the list may be older than this line (a call that ended in a chat left open). Lines shown together share one read.
    void read(conversationId, e);
    return () => {
      e.listeners.delete(setList);
      if (e.listeners.size > 0) return;
      // Nothing shows this chat any more: forget it, so the next visit (or the next person signed in here) reads it
      // afresh rather than seeing a list that stopped updating (review r1, Gemini 12 / GLM 9).
      e.stopPoll?.();
      e.stopPoll = null;
      if (entries.get(conversationId) === e) entries.delete(conversationId);
    };
  }, [conversationId, callId]);
  return callId ? list.filter((r) => r.callId === callId) : [];
}
