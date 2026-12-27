/**
 * @file use-people-notices.ts
 * @description P1857 round 9, D113: "{name} joined" and "{name} left" in a call of a group or a meeting. Who is there when
 * you come in is not news, nor is a connection that drops and is back at once: the call is compared with what was last said
 * two seconds after a change. A call of two says it on its own screen (P1793). P1908: going to a breakout room and coming
 * back is neither.
 */
import { useEffect, useRef } from 'react';
import type { CallTile } from '@/lib/calls/call-config';
import type { Breakout } from '@/lib/calls/breakout';
import { useRoomCall } from '@/app/contexts/call-context';
import { getFirstName } from '@/app/components/partners/utils';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { sayInCall } from './call-notices';

export const PEOPLE_SETTLE_MS = 2000;

let said = 0;

/** They went to another room of the call, by the server's copy of its rooms. */
const wentElsewhere = (copy: Breakout | null, id: string, where: string | null) => {
  const person = copy?.open ? copy.people[id] : undefined;
  return person !== undefined && person.present && person.current !== where;
};

/** `on`: you are connected to a call that is not one-on-one. `where`: the breakout room you are in (P1908); who is there when
 *  you come in is not news, and nobody left when you moved. */
export function usePeopleNotices(tiles: readonly CallTile[], on: boolean, where: string | null = null): void {
  const known = useRef<Map<string, string> | null>(null);
  const now = useRef(tiles);
  now.current = tiles;
  const at = useRef(where);
  if (at.current !== where) {
    at.current = where;
    known.current = null;
  }
  const copy = useRef<Breakout | null>(null);
  copy.current = useRoomCall()?.breakouts?.copy ?? null;
  const met = useRef(new Set<string>());
  const others = tiles.filter((t) => !t.isLocal).map((t) => t.identity).sort().join(' ');
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => {
      const before = known.current;
      const here = new Map(now.current.filter((t) => !t.isLocal).map((t) => [t.identity, getFirstName(t.name)]));
      known.current = here;
      const back = (id: string) => copy.current !== null && met.current.has(id);
      const news = before ? [...here].filter(([id]) => !before.has(id) && !back(id)) : [];
      here.forEach((_, id) => met.current.add(id));
      if (!before) return;
      const joined = news.map(([, name]) => name);
      const gone = [...before].filter(([id]) => !here.has(id) && !wentElsewhere(copy.current, id, where));
      gone.forEach(([id]) => met.current.delete(id)); // out of the call: their return is news again
      const left = gone.map(([, name]) => name);
      if (joined.length) sayInCall({ id: `people:${++said}`, kind: 'people', text: CALL_SCREEN_COPY.joinedCall(joined) });
      if (left.length) sayInCall({ id: `people:${++said}`, kind: 'people', text: CALL_SCREEN_COPY.leftCall(left) });
    }, PEOPLE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [others, on, where]);
}
