import { useRef, type Dispatch, type SetStateAction, type TouchEvent } from 'react';

const SWIPE_THRESHOLD_PX = 40;

/** A horizontal swipe turns the page: left goes forward, right goes back. Shared by the call stage and the share strip. */
export function useSwipePager(totalPages: number, setPage: Dispatch<SetStateAction<number>>) {
  const touchStartX = useRef<number | null>(null);
  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => { touchStartX.current = e.touches[0]?.clientX ?? null; };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || totalPages <= 1) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    touchStartX.current = null;
    if (dx < -SWIPE_THRESHOLD_PX) setPage((p) => Math.min(totalPages - 1, p + 1));
    else if (dx > SWIPE_THRESHOLD_PX) setPage((p) => Math.max(0, p - 1));
  };
  return { onTouchStart, onTouchEnd };
}
