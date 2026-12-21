/**
 * @file use-sheet-over.ts
 * @description P1857 round 7, D102: a round's sheet on a phone for someone watching it lies over the call (it stands outside
 * the call's column), so the pictures would run on under it. While it is open this measures how far it covers the stage and
 * writes it as `--sheet-over` on the screen it is placed in; the stage keeps that much free at its bottom, so the pair's
 * pictures end where the sheet begins and grow back when it gets shorter (a point closed).
 */
import { useEffect, type RefObject } from 'react';

const STAGE = '[data-testid="call-stage-viewport"]';

export function useSheetOver(sheet: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = sheet.current;
    const root = el?.offsetParent instanceof HTMLElement ? el.offsetParent : null;
    if (!on || !el || !root || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const stage = root.querySelector<HTMLElement>(STAGE);
      const over = stage ? Math.max(0, stage.getBoundingClientRect().bottom - el.getBoundingClientRect().top) : 0;
      root.style.setProperty('--sheet-over', `${Math.round(over)}px`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    const stage = root.querySelector<HTMLElement>(STAGE);
    if (stage) watch.observe(stage);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--sheet-over');
    };
  }, [sheet, on]);
}
