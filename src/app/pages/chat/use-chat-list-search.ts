/**
 * @file use-chat-list-search.ts
 * @description P1751: debounced remote search for the main chat list — people (connected + admin),
 * message text, and exact @handle lookup (including bare 1-char handles), with hidden-tab gating.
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
}

const IDLE: RemoteSearchResults = { status: 'idle', people: [], messages: [], handleHit: null, failed: false };

/**
 * Runs people + message search when `query.length >= 2` and exact-handle lookup whenever
 * `normalizeHandleQuery(query)` is non-empty (so bare 1-char handles work too).
 * `revision` bumps when a message was edited or deleted: the same search re-reads quietly when visible.
 */
export function useChatListSearch(query: string, revision: number): RemoteSearchResults {
  const [state, setState] = useState<RemoteSearchResults>(IDLE);
  const searched = useRef('');

  useEffect(() => {
    const wantList = query.length >= SEARCH_MIN_CHARS;
    const wantHandle = normalizeHandleQuery(query) !== '';
    if (!wantList && !wantHandle) {
      searched.current = '';
      setState(IDLE);
      return;
    }

    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const same = searched.current === query;
    searched.current = query;
    // Clear prior remote rows, handleHit, and error flag immediately on query change so stale results are never clickable.
    if (!same) setState({ status: 'loading', people: [], messages: [], handleHit: null, failed: false });

    const dispatch = () => {
      if (!live || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      const peopleReq = wantList ? searchPeople(query) : Promise.resolve<ChatPerson[]>([]);
      const messagesReq = wantList ? searchMessages(query) : Promise.resolve<ChatSearchHit[]>([]);
      const handleReq = wantHandle ? findProfileByHandle(query) : Promise.resolve<HandleMatch | null>(null);
      Promise.allSettled([peopleReq, messagesReq, handleReq]).then(([people, messages, handle]) => {
        if (!live) return;
        setState({
          status: 'ready',
          people: people.status === 'fulfilled' ? people.value : [],
          messages: messages.status === 'fulfilled' ? messages.value : [],
          handleHit: handle.status === 'fulfilled' ? handle.value : null,
          failed: people.status === 'rejected' || messages.status === 'rejected' || handle.status === 'rejected',
        });
      });
    };

    const schedule = () => {
      clearTimeout(timer);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      timer = setTimeout(dispatch, same ? 0 : SEARCH_DEBOUNCE_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') clearTimeout(timer);
      else schedule();
    };

    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    schedule();

    return () => {
      live = false;
      clearTimeout(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [query, revision]);

  return state;
}
