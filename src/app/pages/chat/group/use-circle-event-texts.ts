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
  const [, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    const run = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const missing = (JSON.parse(key) as string[]).filter((b) => !texts.current.has(b) && !failed.current.has(b));
      if (missing.length === 0) return;
      circleEventTexts(missing).then(
        (got) => {
          if (!live) return;
          for (const [b, t] of got) texts.current.set(b, t);
          for (const b of missing) if (!got.has(b)) failed.current.add(b);
          setVersion((v) => v + 1);
        },
        () => {
          if (!live) return;
          for (const b of missing) failed.current.add(b);
          setVersion((v) => v + 1);
        },
      );
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', run);
    };
  }, [key]);

  return (body) => {
    if (!body) return null;
    const hit = texts.current.get(body);
    if (hit) return hit;
    return failed.current.has(body) ? GROUP_COPY.eventFallback : null;
  };
}
