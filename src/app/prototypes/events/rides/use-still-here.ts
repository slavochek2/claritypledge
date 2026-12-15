/**
 * @file use-still-here.ts
 * @description P1811: for a tap that opens the event chat only after a network call. `mark()` remembers where the tap started;
 * the returned check is true only while the person is still on that page, so a slow answer never pulls them back from another.
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export function useStillHere(): () => () => boolean {
  const location = useLocation();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const key = useRef(location.key);
  key.current = location.key;
  return () => {
    const startedAt = key.current;
    return () => mounted.current && key.current === startedAt;
  };
}
