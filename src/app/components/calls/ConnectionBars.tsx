/**
 * @file ConnectionBars.tsx
 * @description P1862: whose connection is weak. `ConnectionBars` is three small bars for one person, from the call engine's
 * own rating; `WeakConnectionNotice` is the one line that says it in words once it has lasted.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import { isWeak, steadyWeak, type WeakMemory } from '@/lib/calls/connection-rating';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { useBringsControlsBack } from './room/hidden-controls-context';

const FILLED = { excellent: 3, good: 2, poor: 1, lost: 0 } as const;
const HEIGHTS = ['h-1', 'h-2', 'h-3'];

/** Draws nothing until the engine has rated the connection (`onlyWhenWeak`: nor while it is not weak). */
export function ConnectionBars({ quality, className, onlyWhenWeak = false }: { quality: CallTile['quality']; className?: string; onlyWhenWeak?: boolean }) {
  useLanguage();
  if (!quality || quality === 'unknown') return null;
  const weak = isWeak(quality);
  // D87: on a phone during a round the bars say something only when the connection is weak.
  if (onlyWhenWeak && !weak) return null;
  const label = ROOM_CALL_COPY.connection[quality];
  return (
    <span role="img" aria-label={label} title={label} data-testid="connection-bars" data-quality={quality} className={cn('inline-flex h-3 shrink-0 items-end gap-px', className)}>
      {HEIGHTS.map((h, i) => (
        <span key={h} aria-hidden="true" className={cn('w-[3px] rounded-sm', h, i < FILLED[quality] ? (weak ? 'bg-amber-400' : 'bg-white') : weak ? 'bg-amber-400/40' : 'bg-white/35')} />
      ))}
    </span>
  );
}

/** The bars on their own dark label, for a picture that carries no name: only a screen reader gets it. `onlyWhenWeak`: your
 *  own small picture on a phone (P1857 D122). */
export function CornerBars({ quality, name, onlyWhenWeak = false }: { quality: CallTile['quality']; name: string; onlyWhenWeak?: boolean }) {
  if (!quality || quality === 'unknown' || (onlyWhenWeak && !isWeak(quality))) return null;
  return (
    <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 flex items-center rounded bg-black/60 p-1">
      <span className="sr-only">{name}</span>
      <ConnectionBars quality={quality} />
    </span>
  );
}

/** The person to name: you first, then the first other person in tile order. */
function useWeakPerson(tiles: CallTile[]): CallTile | null {
  const memory = useRef<WeakMemory>(new Map());
  const [, look] = useState(0);
  const step = steadyWeak(memory.current, tiles, Date.now());
  useEffect(() => {
    memory.current = step.memory;
    if (step.nextAt === null) return;
    const t = setTimeout(() => look((n) => n + 1), Math.max(0, step.nextAt - Date.now()));
    return () => clearTimeout(t);
  });
  const weak = tiles.filter((t) => step.memory.get(t.identity)?.weak);
  return weak.find((t) => t.isLocal) ?? weak[0] ?? null;
}

/** Not while the call reconnects: the screen already says that. */
export function WeakConnectionNotice({ tiles, connected }: { tiles: CallTile[]; connected: boolean }) {
  useLanguage();
  const weak = useWeakPerson(tiles);
  const person = connected ? weak : null;
  useBringsControlsBack(person ? [person.identity] : []);
  if (!person) return null;
  return (
    <p role="status" data-testid="call-weak-connection" className="px-4 text-center text-sm text-white [overflow-wrap:anywhere]">
      {person.isLocal ? ROOM_CALL_COPY.yourConnectionWeak : ROOM_CALL_COPY.theirConnectionWeak(person.name)}
    </p>
  );
}
