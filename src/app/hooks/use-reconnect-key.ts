/**
 * @file use-reconnect-key.ts
 * @description When a page that is not showing live data reads again (P1369), shared by every such page (P1848).
 */
import { useEffect, useRef, useState } from 'react';
import { useConnectivity } from '@/app/contexts/offline-status-context';

/**
 * A number that changes once per reconnect while `notLive` (what is on screen is a saved copy, or nothing), and never
 * because `notLive` itself changed. P1848: it used to jump from 0 to the tick the moment a read gave up, so that read
 * was started over and its late answer thrown away.
 */
export function useReconnectKey(notLive: boolean): number {
  const { reconnectTick } = useConnectivity();
  const [key, setKey] = useState(0);
  const notLiveRef = useRef(notLive);
  useEffect(() => {
    notLiveRef.current = notLive;
  }, [notLive]);
  const seenTick = useRef(reconnectTick);
  useEffect(() => {
    if (seenTick.current === reconnectTick) return;
    seenTick.current = reconnectTick;
    if (notLiveRef.current) setKey((k) => k + 1);
  }, [reconnectTick]);
  return key;
}
