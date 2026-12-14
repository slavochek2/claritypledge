/**
 * @file use-call-recordings.ts
 * @description P1799 §11: a chat's recordings for its call lines. One read per chat, shared by every call line of that
 * chat (a chat shows many lines; each line picks its own call's recordings). Re-read every 30 s while the page is visible
 * and any recording is still arriving or being combined; a finished, combined list is not polled. A chat no call line shows
 * is forgotten, so a later visit reads it again.
 */
import { useEffect, useState } from 'react';
import { listCallRecordings, type CallRecordingListing } from '@/app/data/call-recordings';
import { startVisiblePoll } from '@/lib/visible-poll';

const POLL_MS = 30_000;

interface Entry {
  list: CallRecordingListing[] | null;
  reading: Promise<void> | null;
  listeners: Set<(l: CallRecordingListing[]) => void>;
  stopPoll: (() => void) | null;
}

const entries = new Map<string, Entry>();

/** A recording still waiting for devices or for its combine run. */
export function stillOpen(r: CallRecordingListing): boolean {
  return r.combineState === 'waiting' || r.combineState === 'running' || r.stoppedAt === null;
}

function entryOf(conversationId: string): Entry {
  let e = entries.get(conversationId);
  if (!e) {
    e = { list: null, reading: null, listeners: new Set(), stopPoll: null };
    entries.set(conversationId, e);
  }
  return e;
}

function read(conversationId: string, e: Entry): Promise<void> {
  e.reading ??= listCallRecordings(conversationId)
    .then((list) => {
      if (entries.get(conversationId) !== e) return; // forgotten meanwhile: a later visit reads again
      e.list = list;
      e.listeners.forEach((l) => l(list));
      const open = list.some(stillOpen);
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
export function useCallRecordings(conversationId: string, callId: string | null): CallRecordingListing[] {
  const [list, setList] = useState<CallRecordingListing[]>(() => entries.get(conversationId)?.list ?? []);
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
