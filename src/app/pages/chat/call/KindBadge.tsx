/**
 * @file KindBadge.tsx
 * @description "point" or "story", before the words of one in the round's choice.
 */
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';

export function KindBadge({ kind }: { kind: EligibleRoundTopic['kind'] }) {
  return (
    <span className="mr-1.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
      {kind}
    </span>
  );
}
