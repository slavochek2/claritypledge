/**
 * @file use-door-host.ts
 * @description P1809 (founder, 2026-12-15): the first screen of a meeting link says who invites. Asked once, for a signed-out person
 * only (a signed-in one reads the meeting itself). A failed look keeps the door usable, without the name.
 */
import { useEffect, useState } from 'react';
import { peekDoor, type MeetingDoor } from '@/app/data/meeting-service';

/** Null until the server answers. */
export function useDoorHost(code: string, ask: boolean): MeetingDoor | null {
  const [door, setDoor] = useState<MeetingDoor | null>(null);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    peekDoor(code)
      .catch((): MeetingDoor => ({ state: 'open', hostName: null }))
      .then((d) => live && setDoor(d));
    return () => {
      live = false;
    };
  }, [code, ask]);
  return door;
}
