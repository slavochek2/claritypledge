/**
 * @file use-back-beside-tabs.ts
 * @description P1857 round 7, D96: the way back from a Clarify thread stands left of the tabs while both tab names still
 * fit there in full; otherwise it stands on the line under them. Measured from the names' own widths, so moving the arrow
 * does not change the answer (no flicker between the two places).
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** The arrow (40 px) and the row's gap (4 px). */
const ARROW_ROOM = 44;
/** A tab's padding (px-2 on each side) and the list's border. */
const TAB_PADDING = 16;
const LIST_BORDER = 2;

/** How wide a tab's name is laid out, cut or not. A page without layout (no measuring of a range) reads 0: it fits. */
function nameWidth(tab: Element): number {
  const range = document.createRange();
  if (typeof range.getBoundingClientRect !== 'function') return 0;
  range.selectNodeContents(tab);
  return range.getBoundingClientRect().width;
}

/** Whether both names fit in full beside the arrow. `arrowIn`: the arrow is in the row now (the list is narrower by it). */
export function backFitsBeside(listWidth: number, names: number[], arrowIn: boolean): boolean {
  if (names.length === 0 || listWidth <= 0) return true;
  const room = listWidth + (arrowIn ? 0 : -ARROW_ROOM) - LIST_BORDER;
  return Math.max(...names.map((w) => w + TAB_PADDING)) * names.length <= room;
}

export function useBackBesideTabs(on: boolean, onUnder?: (under: boolean) => void) {
  const listRef = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState(true);
  const besideRef = useRef(beside);
  besideRef.current = beside;
  const measure = useCallback(() => {
    const list = listRef.current;
    if (!on || !list) return;
    const names = Array.from(list.querySelectorAll('[role="tab"]')).map(nameWidth);
    const next = backFitsBeside(list.getBoundingClientRect().width, names, besideRef.current);
    if (next !== besideRef.current) setBeside(next);
  }, [on]);
  useLayoutEffect(() => {
    measure();
    const list = listRef.current;
    if (!on || !list || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    return () => ro.disconnect();
  }, [on, measure]);
  const under = on && !beside;
  useLayoutEffect(() => { onUnder?.(under); }, [under, onUnder]);
  return { listRef, beside: !on || beside };
}
