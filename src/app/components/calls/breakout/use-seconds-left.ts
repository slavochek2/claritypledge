/** @file use-seconds-left.ts @description P1908: the rooms' countdown on this screen, by the server's clock. It ticks only while there is an end. */
import { useEffect, useState } from 'react';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { LAST_SECONDS, deadlineOf, secondsLeft, serverNow, type Breakout } from '@/lib/calls/breakout';

export function useSecondsLeft(copy: Breakout | null, open: boolean): number | null {
  const [, tick] = useState(0);
  const running = open && copy !== null && deadlineOf(copy) !== null;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [running]);
  return running && copy ? secondsLeft(copy, serverNow()) : null;
}

/** This person is in a room and its last seconds have begun: when the rooms close, else null. It renders at that moment only. */
export function useRoomEnding(b: Pick<Breakouts, 'copy' | 'open' | 'room'> | undefined): number | null {
  const [, again] = useState(0);
  const end = b?.open && b.room && b.copy ? deadlineOf(b.copy) : null;
  const begins = end === null ? null : end - LAST_SECONDS * 1000;
  useEffect(() => {
    if (begins === null) return;
    const wait = begins - serverNow();
    if (wait <= 0) return;
    const timer = setTimeout(() => again((n) => n + 1), wait + 50);
    return () => clearTimeout(timer);
  }, [begins]);
  return begins !== null && serverNow() >= begins ? end : null;
}
