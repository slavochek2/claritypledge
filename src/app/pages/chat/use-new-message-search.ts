/**
 * @file use-new-message-search.ts
 * @description P1751: debounced people + exact-handle search for NewMessageDialog, with timeout,
 * unified retry, and hidden-tab gating. Split out of NewMessageDialog.tsx to stay under the ratchet.
 */
import { useEffect, useRef, useState } from 'react';
import { searchPeople, type ChatPerson } from '@/app/data/chat-service';
import { findProfileByHandle, normalizeHandleQuery, type HandleMatch } from '@/app/data/contact-code-service';

const DEBOUNCE_MS = 250;
/** A read that has not answered by now is a failure (with Retry), never an endless "Loading…". */
export const PICKER_TIMEOUT_MS = 10_000;

export type PeopleSearchState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; people: ChatPerson[]; forQuery: string };
export type HandleSearchState =
  | { status: 'idle'; hit: null; forQuery: string }
  | { status: 'loading'; hit: null; forQuery: string }
  | { status: 'error'; hit: null; forQuery: string }
  | { status: 'ready'; hit: HandleMatch | null; forQuery: string };

export function useNewMessageSearch(q: string) {
  const [attempt, setAttempt] = useState(0);
  const [peopleState, setPeopleState] = useState<PeopleSearchState>({ status: 'loading' });
  const [handleState, setHandleState] = useState<HandleSearchState>({ status: 'idle', hit: null, forQuery: '' });
  const retryNow = useRef(false);

  useEffect(() => {
    let live = true;
    let dispatched = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const delay = retryNow.current || !q ? 0 : DEBOUNCE_MS;
    const wantHandle = normalizeHandleQuery(q) !== '';
    retryNow.current = false;

    // Clear any prior handle hit or stale handle error immediately so an older query never bleeds into the new one.
    // Do not switch status to 'loading' until the debounce pause ends (avoids flashing status indicators on keystrokes).
    setHandleState((s) =>
      !wantHandle || s.hit !== null || (s.status === 'error' && s.forQuery !== q)
        ? { status: 'idle', hit: null, forQuery: q }
        : s,
    );

    const dispatch = () => {
      if (!live || dispatched || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      dispatched = true;
      setPeopleState((s) => (s.status === 'ready' ? s : { status: 'loading' }));
      if (wantHandle) setHandleState({ status: 'loading', hit: null, forQuery: q });
      const batchTimeout = setTimeout(() => {
        if (!live) return;
        setPeopleState({ status: 'error' });
        if (wantHandle) setHandleState({ status: 'error', hit: null, forQuery: q });
      }, PICKER_TIMEOUT_MS);
      giveUp = batchTimeout;

      const pReq = searchPeople(q);
      const hReq = wantHandle ? findProfileByHandle(q) : Promise.resolve<HandleMatch | null>(null);
      Promise.allSettled([pReq, hReq]).then(([pRes, hRes]) => {
        clearTimeout(batchTimeout);
        if (!live) return;
        if (pRes.status === 'fulfilled') setPeopleState({ status: 'ready', people: pRes.value, forQuery: q });
        else setPeopleState({ status: 'error' });

        if (!wantHandle) setHandleState({ status: 'idle', hit: null, forQuery: q });
        else if (hRes.status === 'fulfilled') setHandleState({ status: 'ready', hit: hRes.value, forQuery: q });
        else setHandleState({ status: 'error', hit: null, forQuery: q });
      });
    };

    const schedule = () => {
      if (dispatched) return;
      clearTimeout(timer);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      timer = setTimeout(dispatch, delay);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') clearTimeout(timer);
      else if (!dispatched) schedule();
    };

    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    schedule();

    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(giveUp);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [q, attempt]);

  const retry = () => {
    retryNow.current = true;
    setAttempt((n) => n + 1);
  };

  // Top pulse bar only renders over an already-loaded list (never alongside "Loading…" or over an error).
  const busy = peopleState.status === 'ready' && (peopleState.forQuery !== q || handleState.status === 'loading');
  return { peopleState, handleState, busy, retry };
}
