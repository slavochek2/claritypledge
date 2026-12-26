/** @file use-seconds-left.ts @description P1908: the rooms' countdown on this screen, by the server's clock. It ticks only while there is an end. */
import { useEffect, useState } from 'react';
import { deadlineOf, secondsLeft, serverNow, type Breakout } from '@/lib/calls/breakout';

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
