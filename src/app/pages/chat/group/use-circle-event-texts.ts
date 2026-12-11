/**
 * @file use-circle-event-texts.ts
 * @description P1800: the sentences of every circle_event line in a loaded message list, resolved in one read per
 * change of the set of bodies (not one call per line). Names are read when the list loads, so an erased account
 * reads "Someone". `null` = still loading; a line whose sentence could not be had reads GROUP_COPY.eventFallback.
 */
import { useEffect, useMemo, useState } from 'react';
import { circleEventTexts } from '@/app/data/group-service';
import type { ChatMessage } from '@/app/data/chat-service';
import { GROUP_COPY } from './group-copy';

type Resolved = { key: string; texts: Map<string, string> | 'failed' };

export function useCircleEventTexts(messages: ChatMessage[]): (body: string | null) => string | null {
  const key = useMemo(() => {
    const bodies = new Set<string>();
    for (const m of messages) if (m.systemKind === 'circle_event' && m.body && !m.isDeleted) bodies.add(m.body);
    return JSON.stringify([...bodies].sort());
  }, [messages]);
  const [resolved, setResolved] = useState<Resolved | null>(null);

  useEffect(() => {
    const bodies = JSON.parse(key) as string[];
    if (bodies.length === 0) return;
    let live = true;
    circleEventTexts(bodies).then(
      (texts) => live && setResolved({ key, texts }),
      () => live && setResolved({ key, texts: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [key]);

  return (body) => {
    if (!body) return null;
    if (resolved?.texts instanceof Map) {
      const hit = resolved.texts.get(body);
      if (hit) return hit;
    }
    // Resolved for an older set of bodies: wait for this set's read rather than flashing the fallback.
    if (!resolved || (resolved.key !== key && resolved.texts !== 'failed')) return null;
    return GROUP_COPY.eventFallback;
  };
}
