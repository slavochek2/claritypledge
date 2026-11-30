/**
 * @file message-rows-skeleton.tsx
 * @description Pulsing message rows (an avatar and two text bars each). The chat's message list and the call screen's chat
 * panel wait both draw these, so a panel that is still downloading looks like the list it turns into (P1711 review round 23,
 * Codex 4). Rows only: each caller wraps them in its own status region.
 */
import { Skeleton } from '@/components/ui/skeleton';

export function MessageRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/4" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      ))}
    </>
  );
}
