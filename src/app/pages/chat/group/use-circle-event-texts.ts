/**
 * @file use-circle-event-texts.ts
 * @description P1800: the sentences of every circle_event line in a loaded message list. Only bodies not yet
 * resolved are read, in one read, and never while the tab is hidden (metered-services rule 3): a batch of "added"
 * lines arriving one by one costs one read per visible change, not one per line. Names are read when the list
 * loads, so an erased account reads "Someone". `null` = still loading; a line whose sentence could not be had reads
 * GROUP_COPY.eventFallback.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { circleEventTexts } from '@/app/data/group-service';
import type { ChatMessage } from '@/app/data/chat-service';
import { GROUP_COPY } from './group-copy';

export function useCircleEventTexts(messages: ChatMessage[]): (body: string | null) => string | null {
  const key = useMemo(() => {
    const bodies = new Set<string>();
    for (const m of messages) if (m.systemKind === 'circle_event' && m.body && !m.isDeleted) bodies.add(m.body);
    return JSON.stringify([...bodies].sort());
  }, [messages]);
  const texts = useRef(new Map<string, string>());
  const failed = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const mounted = useRef(true);
  const [, setVersion] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const run = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      // A body already read, being read, or failed is never requested again (a failed one reads the fallback until the
      // chat is opened again): lines arriving
      // while a read is pending add only their own bodies (one read each), never the earlier ones.
      const missing = (JSON.parse(key) as string[]).filter((b) => !texts.current.has(b) && !failed.current.has(b) && !pending.current.has(b));
      if (missing.length === 0) return;
      for (const b of missing) pending.current.add(b);
      circleEventTexts(missing).then(
        (got) => {
          for (const b of missing) pending.current.delete(b);
          for (const [b, t] of got) texts.current.set(b, t);
          for (const b of missing) if (!got.has(b)) failed.current.add(b);
          if (mounted.current) setVersion((v) => v + 1);
        },
        () => {
          for (const b of missing) {
            pending.current.delete(b);
            failed.current.add(b);
          }
          if (mounted.current) setVersion((v) => v + 1);
        },
      );
    };
    run();
    // Coming back to the tab reads what arrived while it was hidden.
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [key]);

  return (body) => {
    if (!body) return null;
    const hit = texts.current.get(body);
    if (hit) return hit;
    return failed.current.has(body) ? GROUP_COPY.eventFallback : null;
  };
}
