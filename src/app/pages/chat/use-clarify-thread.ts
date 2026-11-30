/**
 * P1631: the drafts of one Clarify thread, read from the database. Read again when a run this tab started ends and every few
 * seconds while a draft is queued or running (another device may be the one running it); never while the tab is hidden.
 * P1744: that poll backs off after failed reads, stops after five in a row, and gives up on a read that has not answered in 10 s.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getClarifyThread, type ClarifyDraft } from '@/app/data/clarify-service';
import { withDeadline } from '@/lib/with-deadline';
import { onClarifyRunEnded, onClarifyThreadTouched } from './clarify-run';
import { useBackoffPoll } from './use-backoff-poll';

// 3 s while it works; after failures 3, 6, 12, 24 s (plus jitter), then stopped until a read works or the tab is shown again
const POLL = { intervalMs: 3_000, capMs: 30_000, maxFailures: 5 };
export const POLL_READ_DEADLINE_MS = 10_000;

export interface ClarifyThreadState {
  drafts: ClarifyDraft[];
  loaded: boolean;
  failed: boolean;
  reload: () => Promise<void>;
  /** The server has just queued this draft again (a Try again): show it as being made at once, before the next read confirms it. */
  markQueued: (draftId: string) => void;
}

export function useClarifyThread(threadRootId: string | null): ClarifyThreadState {
  const [drafts, setDrafts] = useState<ClarifyDraft[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  // the thread this hook currently shows; an answer for another root (the pane moved on) is dropped
  const currentRoot = useRef(threadRootId);
  currentRoot.current = threadRootId;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Requests are numbered; an answer older than one already applied is dropped, so a slow poll never overwrites a newer read.
  const issued = useRef(0);
  const applied = useRef(0);

  // true when the read answered, or failed after a newer read had already answered (its failure is not news). A poll read (`deadline`) that has
  // not answered in POLL_READ_DEADLINE_MS counts as failed and its request is cancelled, so a hung read never stays open beside the next one;
  // its late answer, if any, is dropped (the next read brings the state)
  const read = useCallback(async (deadline: boolean): Promise<boolean> => {
    if (!threadRootId) return false;
    const seq = ++issued.current;
    const cancel = deadline ? new AbortController() : null;
    try {
      const asked = cancel ? getClarifyThread(threadRootId, cancel.signal) : getClarifyThread(threadRootId);
      const next = await (cancel ? withDeadline(asked, POLL_READ_DEADLINE_MS, 'get_clarify_thread') : asked);
      if (!alive.current || currentRoot.current !== threadRootId || seq < applied.current) return true;
      applied.current = seq;
      setDrafts(next);
      setFailed(false);
      return true;
    } catch {
      cancel?.abort();
      // an older read failing after a newer one succeeded is not news
      const stale = seq < applied.current;
      if (!stale && alive.current && currentRoot.current === threadRootId) setFailed(true);
      return stale;
    } finally {
      if (alive.current && currentRoot.current === threadRootId) setLoaded(true);
    }
  }, [threadRootId]);
  // a read made outside the poll (an event, the tab shown, Retry) that worked brings a backed-off or stopped poll back to every 3 s
  const recoveredRef = useRef<() => void>(() => undefined);
  const reload = useCallback(async () => {
    if (await read(false)) recoveredRef.current();
  }, [read]);
  const pollRead = useCallback(() => read(true), [read]);

  useEffect(() => {
    setDrafts([]);
    setFailed(false);
    // no root: nothing to read, which is an empty thread, never a skeleton that never resolves
    setLoaded(!currentRoot.current);
    void reload();
  }, [reload]);

  // Event-driven reads wait while the tab is hidden and catch up once when it is shown again.
  const missed = useRef(false);
  const reloadIfVisible = useCallback(() => {
    if (document.visibilityState === 'hidden') {
      missed.current = true;
      return;
    }
    void reload();
  }, [reload]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden' || !missed.current) return;
      missed.current = false;
      void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);
  useEffect(() => onClarifyRunEnded(() => reloadIfVisible()), [reloadIfVisible]);
  useEffect(() => onClarifyThreadTouched((root) => { if (root === threadRootId) reloadIfVisible(); }), [reloadIfVisible, threadRootId]);

  const working = drafts.some((d) => d.state === 'queued' || d.state === 'running');
  const { recovered } = useBackoffPoll(working, pollRead, POLL);
  recoveredRef.current = recovered;

  const markQueued = useCallback((draftId: string) => {
    // Never older than a read already applied: bump `applied` so a read that was issued before this moment cannot put the failure back.
    // one past the newest request issued so far: every read already in flight is older, and is dropped
    applied.current = issued.current + 1;
    setDrafts((all) => all.map((d) => (d.id === draftId ? { ...d, state: 'queued', errorCode: null } : d)));
    recoveredRef.current(); // the server just answered (it queued the draft): a poll stopped by failed reads starts again
  }, []);

  return { drafts, loaded, failed, reload, markQueued };
}
