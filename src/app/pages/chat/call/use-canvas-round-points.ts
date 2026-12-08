/**
 * @file use-canvas-round-points.ts
 * @description P1779: the canvas points the Speaker and the picked listener can both open. Nothing is read before a
 * listener is picked; a new listener reads again. 50 at a time; while more than one page exists, a search asks the
 * server (after a pause in typing) so it finds points not loaded yet. Read only from a visible tab, no retry.
 * A failed read is reported as `failed`, never as an empty answer, so nothing is dropped for a network error.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { listCanvasRoundPoints, type EligibleRoundTopic } from '@/app/data/call-listening-game';

const SEARCH_PAUSE_MS = 300;
const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

interface Base { key: string; topics: EligibleRoundTopic[]; hasMore: boolean; loading: boolean; failed: boolean }

const emptyBase = (key: string, loading: boolean): Base => ({ key, topics: [], hasMore: false, loading, failed: false });

export function useCanvasRoundPoints(conversationId: string, listenerId: string | null, query: string) {
  const key = `${conversationId}|${listenerId ?? ''}`;
  const [base, setBase] = useState<Base>(() => emptyBase(key, Boolean(listenerId)));
  const [found, setFound] = useState<{ key: string; query: string; topics: EligibleRoundTopic[] } | null>(null);
  const pageLoading = useRef<string | null>(null);
  const baseRef = useRef(base);
  baseRef.current = base;
  // A read skipped in a hidden tab is made when the tab is shown again.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onChange = () => { if (!tabHidden()) setShown((n) => n + 1); };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!listenerId) {
      setBase(emptyBase(key, false));
      return;
    }
    // Not read yet is not an answer: reported as failed, so no pick is dropped on it.
    if (tabHidden()) {
      setBase((b) => (b.key === key && !b.failed && !b.loading ? b : { ...emptyBase(key, false), failed: true }));
      return;
    }
    // Shown again with an answer already in hand for this listener: nothing to read.
    const had = baseRef.current;
    if (had.key === key && !had.loading && !had.failed && shown > 0) return;
    let alive = true;
    setBase(emptyBase(key, true));
    listCanvasRoundPoints({ conversationId, listenerId }).then(
      (r) => { if (alive) setBase({ key, topics: r.topics, hasMore: r.hasMore, loading: false, failed: false }); },
      () => { if (alive) setBase({ ...emptyBase(key, false), failed: true }); },
    );
    return () => { alive = false; };
  }, [key, conversationId, listenerId, shown]);

  const current = base.key === key ? base : emptyBase(key, Boolean(listenerId));
  const q = query.trim();
  const searchServer = current.hasMore && q.length > 0;

  useEffect(() => {
    if (!searchServer || !listenerId) return;
    let alive = true;
    const t = setTimeout(() => {
      if (tabHidden()) return;
      listCanvasRoundPoints({ conversationId, listenerId, query: q }).then(
        (r) => { if (alive) setFound({ key, query: q, topics: r.topics }); },
        // A failed search answers with nothing found, so the list stops showing it as still loading.
        () => { if (alive) setFound({ key, query: q, topics: [] }); },
      );
    }, SEARCH_PAUSE_MS);
    return () => { alive = false; clearTimeout(t); };
  }, [searchServer, key, conversationId, listenerId, q, shown]);

  // Read again after a failure (the shown counter re-runs the read, which skips only a good answer).
  const retry = useCallback(() => setShown((n) => n + 1), []);

  const loadMore = useCallback(() => {
    // One page at a time: a second press while one is out would ask for the same offset twice.
    if (!listenerId || !current.hasMore || tabHidden() || pageLoading.current === key) return;
    pageLoading.current = key;
    const offset = current.topics.length;
    listCanvasRoundPoints({ conversationId, listenerId, offset })
      .then(
        (r) => setBase((b) => (b.key === key && b.topics.length === offset ? { ...b, topics: [...b.topics, ...r.topics], hasMore: r.hasMore } : b)),
        () => undefined,
      )
      .finally(() => { if (pageLoading.current === key) pageLoading.current = null; });
  }, [conversationId, listenerId, key, current.hasMore, current.topics.length]);

  // A server search answers for the text typed; meanwhile the loaded points are filtered on the client.
  const answered = found?.key === key && found.query === q;
  const serverHits = searchServer && answered ? found.topics : null;
  return {
    topics: current.topics,
    searchHits: serverHits,
    hasMore: current.hasMore,
    loading: current.loading || (searchServer && !answered),
    failed: current.failed,
    loadMore,
    retry,
  };
}
