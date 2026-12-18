/**
 * @file ScoreBars.tsx
 * @description Live bars for all 51 movement scores, grouped by face area, left and right side by side, each with a
 * tick at the person's resting value. Updated about 10 times a second by writing styles through refs, not React state.
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import type { LoopCtx } from './face-loop';
import { MOVEMENT_GROUPS, MOVEMENTS } from './movements';

const REFRESH_MS = 100;

function Bar({ name, side, register }: { name: string; side: string; register: (name: string, el: HTMLElement | null, kind: 'fill' | 'tick') => void }) {
  return (
    <div className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded border border-slate-500 bg-white" data-movement={name} title={side ? `${side}: ${name}` : name}>
      <div ref={(el) => register(name, el, 'fill')} className="h-full origin-left bg-slate-500" style={{ transform: 'scaleX(0)' }} />
      <div ref={(el) => register(name, el, 'tick')} className="absolute top-0 h-full w-1 bg-black" style={{ left: '0%' }} />
    </div>
  );
}

export function ScoreBars({ ctxRef }: { ctxRef: MutableRefObject<LoopCtx> }) {
  const fills = useRef(new Map<string, HTMLElement>());
  const ticks = useRef(new Map<string, HTMLElement>());

  const register = (name: string, el: HTMLElement | null, kind: 'fill' | 'tick') => {
    const map = kind === 'fill' ? fills.current : ticks.current;
    if (el) map.set(name, el); else map.delete(name);
  };

  useEffect(() => {
    const paint = () => {
      const { reading, profile } = ctxRef.current;
      for (const name of MOVEMENTS) {
        const value = Math.min(1, Math.max(0, reading?.scores[name] ?? 0));
        const fill = fills.current.get(name);
        if (fill) fill.style.transform = `scaleX(${value})`;
        const tick = ticks.current.get(name);
        if (!tick) continue;
        const at = Math.min(1, Math.max(0, profile.rest[name] ?? 0)) * 100;
        tick.style.left = `${at}%`;
        // Shifted by the same share of its own width, so the mark stays inside the bar at both ends.
        tick.style.transform = `translateX(-${at}%)`;
      }
    };
    paint();
    const timer = window.setInterval(paint, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [ctxRef]);

  return (
    <section className="flex w-full flex-col gap-3" aria-label="What the reader sees">
      <p className="text-xs text-muted-foreground">Left is your left. The black mark is your resting value.</p>
      {MOVEMENT_GROUPS.map((group) => (
        <div key={group.label} className="flex flex-col gap-1.5">
          <h2 className="text-sm font-semibold">{group.label}</h2>
          {group.rows.map((row) => (
            <div key={row.label} className="flex flex-col gap-0.5">
              <span className="text-xs">{row.label}</span>
              <div className="flex gap-2">
                {row.single !== undefined
                  ? <Bar name={row.single} side="" register={register} />
                  : <>
                    <Bar name={row.left ?? ''} side="left" register={register} />
                    <Bar name={row.right ?? ''} side="right" register={register} />
                  </>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
