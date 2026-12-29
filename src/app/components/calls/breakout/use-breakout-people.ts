/**
 * @file use-breakout-people.ts
 * @description P1908: everyone in the call, in whichever room. This page's own tiles hold only the people of its room; the
 * others come from the server's copy, with their names from the public profile read the chat uses, once per person.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CallTile } from '@/lib/calls/use-call';
import type { Breakout } from '@/lib/calls/breakout';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useLanguage } from '@/i18n/use-language';
import { whenVisible } from '@/lib/visible-poll';
import { BREAKOUT_COPY } from './breakout-copy';

export interface RoomPerson { id: string; name: string; avatarUrl: string | null; avatarColor: string | null; hasPledged: boolean }

export function useBreakoutPeople(tiles: readonly CallTile[], copy: Breakout | null, open: boolean, known?: Record<string, ChatAuthor>): RoomPerson[] {
  const language = useLanguage(); // the list below holds the word for a person without a name
  const [loaded, setLoaded] = useState<Record<string, ChatAuthor>>({});
  const asked = useRef(new Set<string>());
  const elsewhere = copy && open ? Object.entries(copy.people).filter(([, p]) => p.present).map(([id]) => id) : [];
  const key = [...new Set([...tiles.map((t) => t.identity), ...elsewhere])].sort().join('|');
  useEffect(() => {
    const missing = key.split('|').filter((id) => id && !known?.[id] && !asked.current.has(id));
    if (missing.length === 0) return;
    return whenVisible(() => {
      missing.forEach((id) => asked.current.add(id));
      getChatAuthors(missing).then(
        (rows) => setLoaded((was) => ({ ...was, ...Object.fromEntries(rows.map((r) => [r.id, r])) })),
        () => missing.forEach((id) => asked.current.delete(id)), // read again when the people change
      );
    });
  }, [key, known]);
  return useMemo(() => {
    const said = new Map(tiles.map((t) => [t.identity, t.name]));
    return key.split('|').filter(Boolean).map((id) => {
      const a = known?.[id] ?? loaded[id];
      return { id, name: said.get(id) || a?.name || BREAKOUT_COPY.someone, avatarUrl: a?.avatarUrl ?? null, avatarColor: a?.avatarColor ?? null, hasPledged: a?.hasPledged ?? false };
    }).sort((a, b) => a.name.localeCompare(b.name));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `language`: the words in the list are made again on a change
  }, [key, tiles, known, loaded, language]);
}
