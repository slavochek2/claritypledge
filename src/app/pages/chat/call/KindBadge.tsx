/**
 * @file KindBadge.tsx
 * @description "point" or "story", before the words of one in the round's choice.
 */
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { useLanguage } from '@/i18n/use-language';
import { kindWord } from '@/app/components/shared/kind-labels';

export function KindBadge({ kind }: { kind: EligibleRoundTopic['kind'] }) {
  useLanguage();
  return (
    <span className="mr-1.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
      {kindWord(kind)}
    </span>
  );
}
