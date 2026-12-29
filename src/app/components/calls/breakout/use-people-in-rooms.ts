/**
 * @file use-people-in-rooms.ts
 * @description P1908: the call's People list while breakout rooms are open: the people of this page's room as before, then
 * everyone in another room, with its name, so the host can mute or remove them from there. Their microphones are not known
 * here, so Mute is offered.
 */
import { useMemo } from 'react';
import { useLanguage } from '@/i18n/use-language';
import type { CallContextValue } from '@/app/contexts/call-context';
import { roomOf } from '@/lib/calls/breakout';
import type { CallPerson } from '../use-call-people';
import { BREAKOUT_COPY } from './breakout-copy';
import { useBreakoutPeople } from './use-breakout-people';

const NOBODY: CallContextValue['call']['tiles'] = [];

export function usePeopleInRooms(people: CallPerson[], ctx: CallContextValue | null | undefined): CallPerson[] {
  const language = useLanguage(); // the list below holds the words for the main room
  const b = ctx?.breakouts;
  const copy = b?.open ? b.copy : null;
  const all = useBreakoutPeople((copy && ctx?.call.tiles) || NOBODY, copy, copy !== null);
  return useMemo(() => {
    if (!copy) return people;
    const here = new Set(people.map((p) => p.identity));
    return [...people, ...all.filter((p) => !here.has(p.id) && copy.people[p.id]?.present).map((p) => ({
      identity: p.id, name: p.name, isLocal: false, micMuted: false, slug: null, avatarUrl: p.avatarUrl, avatarColor: p.avatarColor, hasPledged: p.hasPledged,
      where: roomOf(copy, copy.people[p.id]?.current)?.name ?? BREAKOUT_COPY.mainRoom,
    }))];
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `language`: the words in the list are made again on a change
  }, [people, all, copy, language]);
}
