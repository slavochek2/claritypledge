/**
 * @file use-said-height.ts
 * @description P1857 D102, D115: what the call says under the pictures on a phone (the microphone was lost, the call is about
 * to end) stands between them and the round's sheet, and its height is not known beforehand. This writes it as `--said-line`
 * on the call's column, where the sheet's room counts it (`PAIR_ROOM`, room-style.ts), so the pictures keep their size.
 */
import { useEffect, type RefObject } from 'react';

export function useSaidHeight(column: RefObject<HTMLElement | null>, said: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const root = column.current;
    const el = said.current;
    if (!on || !root || !el || typeof ResizeObserver === 'undefined') return;
    // What it holds, not its box: squeezed between the pictures and the sheet, the box can be lower than its words.
    const measure = () => root.style.setProperty('--said-line', `${el.scrollHeight}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--said-line');
    };
  }, [column, said, on]);
}
