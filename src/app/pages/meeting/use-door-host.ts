/**
 * @file use-door-host.ts
 * @description P1809 (founder, 2026-12-15): the first screen of a meeting link says who invites. Asked once, for a signed-out person
 * only (a signed-in one reads the meeting itself). A failed look keeps the door usable, without the name. The press
 * reads the link again before it makes an account (a dead link left people signed in as a guest).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { whenVisible } from '@/lib/visible-poll';
import { peekDoor, type MeetingDoor } from '@/app/data/meeting-service';

export interface DoorLink {
  /** Null until the server answers. */
  door: MeetingDoor | null;
  /** What the server says about this link now: the look already on its way, else a new one (the host may have replaced the link
   *  since the door opened). Rejects when it cannot be read. */
  read: () => Promise<MeetingDoor>;
}

/** One link per mounted page (the page is keyed by its code). */
export function useDoorLink(code: string): DoorLink {
  const [door, setDoor] = useState<MeetingDoor | null>(null);
  const look = useRef<Promise<MeetingDoor> | null>(null);
  const read = useCallback(() => {
    look.current ??= peekDoor(code)
      .then((d) => {
        setDoor(d);
        return d;
      })
      .finally(() => {
        look.current = null; // the next press looks again
      });
    return look.current;
  }, [code]);
  return { door, read };
}

const UNREAD: MeetingDoor = { state: 'open', hostName: null };

/** The first look, for a visible tab with nobody signed in. Null until it is answered; unread, the door shows without the name. */
export function useFirstDoorLook({ door, read }: DoorLink, ask: boolean): MeetingDoor | null {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const cancel = whenVisible(() => {
      read().catch(() => live && setFailed(true));
    });
    return () => {
      live = false;
      cancel();
    };
  }, [read, ask]);
  return door ?? (failed ? UNREAD : null);
}
