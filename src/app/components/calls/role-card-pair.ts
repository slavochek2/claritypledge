/**
 * @file role-card-pair.ts
 * @description P1857 round 6, D86: what the two role cards of a pair share. Each card registers its picture's size and its
 * words; one layout is computed for the pair (role-card-fit.ts) and every card reads its own lines from it. A layout is
 * recomputed only when a size, a text or the font changes, never per frame.
 */
import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import type { RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { fitPair, sharedRoom, type Fit, type FitRoom, type WidthOf } from './role-card-fit';

export interface PairEntry { room: FitRoom; side: RoleCardSide; font: string }
export interface PairFit { fit: Fit; indexOf: Record<string, number> }
export interface PairApi {
  fit: PairFit | null;
  register: (id: string, entry: PairEntry | null) => void;
}

export const RolePairContext = createContext<PairApi | null>(null);

const WEIGHT = { role: 800, job: 600 } as const;
const ROLE_TRACKING = 0.025;
let canvas: CanvasRenderingContext2D | null | undefined;

function context2d(): CanvasRenderingContext2D | null {
  if (canvas !== undefined) return canvas;
  // jsdom has no canvas text: it logs a "not implemented" error, so it is not asked.
  const test = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  try {
    canvas = test || typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  } catch {
    canvas = null;
  }
  return canvas;
}

/** Word widths at 1 px of font size, in the card's own font; an estimate where no canvas can say. */
export function widthMeasure(family: string): WidthOf {
  const ctx = context2d();
  return (text, kind) => {
    const extra = kind === 'role' ? text.length * ROLE_TRACKING : 0;
    if (!ctx) return text.length * (kind === 'role' ? 0.68 : 0.52) + extra;
    ctx.font = `${WEIGHT[kind]} 100px ${family || 'sans-serif'}`;
    return ctx.measureText(text).width / 100 + extra;
  };
}

function same(a: PairEntry | undefined, b: PairEntry): boolean {
  return a !== undefined && a.room.width === b.room.width && a.room.height === b.room.height && a.side.id === b.side.id && a.font === b.font;
}

/** The pair's one layout. Null until every registered card has a size. */
export function usePairFit(enabled = true): PairApi {
  const [entries, setEntries] = useState<Record<string, PairEntry>>({});
  const [fonts, setFonts] = useState(0);
  const register = useCallback((id: string, entry: PairEntry | null) => {
    setEntries((was) => {
      if (!entry) {
        if (!(id in was)) return was;
        return Object.fromEntries(Object.entries(was).filter(([key]) => key !== id));
      }
      return same(was[id], entry) ? was : { ...was, [id]: entry };
    });
  }, []);
  useEffect(() => {
    if (!enabled || typeof document === 'undefined' || !document.fonts) return;
    // A font that arrives later is wider or narrower than the one measured with.
    const bump = () => setFonts((n) => n + 1);
    void document.fonts.ready?.then(bump);
    document.fonts.addEventListener?.('loadingdone', bump);
    return () => document.fonts.removeEventListener?.('loadingdone', bump);
  }, [enabled]);
  const fit = useMemo<PairFit | null>(() => {
    const ids = Object.keys(entries).sort();
    const list = ids.flatMap((id) => (entries[id] ? [entries[id]] : []));
    if (list.length === 0 || list.some((e) => e.room.width === 0 || e.room.height === 0)) return null;
    const result = fitPair(list.map((e) => ({ role: e.side.role, job: e.side.job })), sharedRoom(list.map((e) => e.room)), widthMeasure(list[0]?.font ?? ''));
    return { fit: result, indexOf: Object.fromEntries(ids.map((id, i) => [id, i])) };
    // `fonts` says the measure may have changed without any entry changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, fonts]);
  return { fit, register };
}
