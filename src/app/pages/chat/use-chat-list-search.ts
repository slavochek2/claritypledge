/**
 * @file use-chat-list-search.ts
 * @description P1751: debounced remote search for the main chat list — people (connected + admin),
 * message text, and exact @handle lookup (including bare 1-char handles), with hidden-tab gating
 * and same-query retry.
 */
import { useEffect, useRef, useState } from 'react';
import { searchMessages, searchPeople, type ChatPerson, type ChatSearchHit } from '@/app/data/chat-service';
import { findProfileByHandle, normalizeHandleQuery, type HandleMatch } from '@/app/data/contact-code-service';

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_MIN_CHARS = 2;

export interface RemoteSearchResults {
  status: 'idle' | 'loading' | 'ready';
  people: ChatPerson[];
  messages: ChatSearchHit[];
  handleHit: HandleMatch | null;
  /** Any applicable request failed: say so rather than show a half-empty list as if it were complete. */
  failed: boolean;
  retry: () => void;
}

type RemoteSearchState = Omit<RemoteSearchResults, 'retry'>;
const IDLE: RemoteSearchState = { status: 'idle', people: [], messages: [], handleHit: null, failed: false };

/**
 * Runs people + message search when `query.length >= 2` and exact-handle lookup whenever
 * `normalizeHandleQuery(query)` is non-empty (so bare 1-char handles work too).
 * `revision` bumps when a message was edited or deleted: the same search re-reads quietly when visible.
 */
export function useChatListSearch(query: string, revision: number): RemoteSearchResults {
  const [state, setState] = useState<RemoteSearchState>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const searched = useRef('');
  const retryNow = useRef(false);
  const lastHandle = useRef<{ query: string; hit: HandleMatch | null } | null>(null);

  useEffect(() => {
    const wantList = query.length >= SEARCH_MIN_CHARS;
    const wantHandle = normalizeHandleQuery(query) !== '';
    if (!wantList && !wantHandle) {
      searched.current = '';
      retryNow.current = false;
      lastHandle.current = null;
      setState(IDLE);
      return;
    }

    let live = true;
    let dispatched = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const immediate = retryNow.current || searched.current === query;
    const same = searched.current === query && !retryNow.current;
    retryNow.current = false;
    searched.current = query;
    // Clear prior remote rows, handleHit, and error flag immediately on query change or retry so stale results are never clickable.
    if (!same) {
      lastHandle.current = null;
      setState({ status: 'loading', people: [], messages: [], handleHit: null, failed: false });
    }

    const dispatch = () => {
      if (!live || dispatched || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      dispatched = true;
      const peopleReq = wantList ? searchPeople(query) : Promise.resolve<ChatPerson[]>([]);
      const messagesReq = wantList ? searchMessages(query) : Promise.resolve<ChatSearchHit[]>([]);
      const reuseHandle = same && lastHandle.current?.query === query;
      const handleReq = !wantHandle
        ? Promise.resolve<HandleMatch | null>(null)
        : reuseHandle
          ? Promise.resolve(lastHandle.current?.hit ?? null)
          : findProfileByHandle(query);
      Promise.allSettled([peopleReq, messagesReq, handleReq]).then(([people, messages, handle]) => {
        if (!live) return;
        const handleHit = handle.status === 'fulfilled' ? handle.value : null;
        if (handle.status === 'fulfilled' && wantHandle) lastHandle.current = { query, hit: handleHit };
        setState({
          status: 'ready',
          people: people.status === 'fulfilled' ? people.value : [],
          messages: messages.status === 'fulfilled' ? messages.value : [],
          handleHit,
          failed: people.status === 'rejected' || messages.status === 'rejected' || handle.status === 'rejected',
        });
      });
    };

    const schedule = () => {
      if (dispatched) return;
      clearTimeout(timer);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      timer = setTimeout(dispatch, immediate ? 0 : SEARCH_DEBOUNCE_MS);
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
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [query, revision, attempt]);

  const retry = () => {
    retryNow.current = true;
    setAttempt((n) => n + 1);
  };

  return { ...state, retry };
}
