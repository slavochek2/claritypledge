/**
 * @file connection-rating.ts
 * @description P1862: the call engine's rating of one person's connection, as the screen uses it: the value itself, and
 * which people have had a weak connection long enough to say so. No engine value is imported (P1749: app shell).
 */
import type { CallQuality } from '@/lib/recording/upload-pacing';

const RATINGS: ReadonlySet<string> = new Set(['excellent', 'good', 'poor', 'lost']);

/** The engine's rating, or 'unknown' for anything it has not said or that we do not know. */
export function ratingOf(raw: unknown): CallQuality {
  return typeof raw === 'string' && RATINGS.has(raw) ? (raw as CallQuality) : 'unknown';
}

export function isWeak(q: CallQuality | undefined): boolean {
  return q === 'poor' || q === 'lost';
}

/** How long a rating must hold before the message appears, and before it goes. */
export const STEADY_MS = 6000;

interface Person {
  identity: string;
  quality?: CallQuality;
}

/** Per person: what the screen says now, and since when the rating has said otherwise (null: it agrees). */
export type WeakMemory = ReadonlyMap<string, { weak: boolean; changingSince: number | null }>;

/**
 * Who is said to have a weak connection at `now`. A change of rating counts once it has held for STEADY_MS, in both
 * directions. `nextAt` is when a pending change falls due (null: nothing pending), so the caller can look again then.
 */
export function steadyWeak(memory: WeakMemory, people: readonly Person[], now: number): { memory: WeakMemory; nextAt: number | null } {
  const next = new Map<string, { weak: boolean; changingSince: number | null }>();
  let nextAt: number | null = null;
  for (const p of people) {
    const was = memory.get(p.identity) ?? { weak: false, changingSince: null };
    const weak = isWeak(p.quality);
    if (weak === was.weak) {
      next.set(p.identity, { weak, changingSince: null });
      continue;
    }
    const since = was.changingSince ?? now;
    const due = since + STEADY_MS;
    if (now >= due) {
      next.set(p.identity, { weak, changingSince: null });
    } else {
      next.set(p.identity, { weak: was.weak, changingSince: since });
      nextAt = nextAt === null ? due : Math.min(nextAt, due);
    }
  }
  return { memory: next, nextAt };
}
