/**
 * @file use-people-notices.ts
 * @description P1857 round 9, D113: "{name} joined" and "{name} left" in a call of a group or a meeting. Who is there when
 * you come in is not news, nor is a connection that drops and is back at once: the call is compared with what was last said
 * two seconds after a change. A call of two says it on its own screen (P1793).
 */
import { useEffect, useRef } from 'react';
import type { CallTile } from '@/lib/calls/call-config';
import { getFirstName } from '@/app/components/partners/utils';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { sayInCall } from './call-notices';

export const PEOPLE_SETTLE_MS = 2000;

let said = 0;

/** `on`: you are connected to a call that is not one-on-one. */
export function usePeopleNotices(tiles: readonly CallTile[], on: boolean): void {
  const known = useRef<Map<string, string> | null>(null);
  const now = useRef(tiles);
  now.current = tiles;
  const others = tiles.filter((t) => !t.isLocal).map((t) => t.identity).sort().join(' ');
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => {
      const before = known.current;
      const here = new Map(now.current.filter((t) => !t.isLocal).map((t) => [t.identity, getFirstName(t.name)]));
      known.current = here;
      if (!before) return;
      const joined = [...here].filter(([id]) => !before.has(id)).map(([, name]) => name);
      const left = [...before].filter(([id]) => !here.has(id)).map(([, name]) => name);
      if (joined.length) sayInCall({ id: `people:${++said}`, kind: 'people', text: CALL_SCREEN_COPY.joinedCall(joined) });
      if (left.length) sayInCall({ id: `people:${++said}`, kind: 'people', text: CALL_SCREEN_COPY.leftCall(left) });
    }, PEOPLE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [others, on]);
}
