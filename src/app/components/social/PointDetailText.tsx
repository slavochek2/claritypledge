/**
 * @file PointDetailText.tsx
 * @description A point's text on its own page, with the ⋯ menu beside it (P1763: Share, and Report on
 * someone else's point or a public point with no author).
 */
import { useLanguage } from '@/i18n/use-language';
import { CardMenu } from '@/app/components/shared/card-footer-controls';
import { pointMenuProps } from '@/app/components/shared/card-menu-props';
import { InlineVisibilityIcon } from '@/app/components/shared';
import { Translatable } from '@/app/components/shared/Translatable';
import { linkifyText } from '@/app/utils/linkify';
import { stripHashtags } from '@/lib/utils';
import type { PointWithCounts } from '@/app/types';

export function PointDetailText({ point, viewerId }: { point: PointWithCounts; viewerId?: string }) {
  useLanguage();
  return (
    <>
      <CardMenu
        type="point"
        id={point.id}
        {...pointMenuProps(point.statement, point.firstValidatorId ?? null, viewerId)}
        className="float-right -mt-2 -mr-2"
      />
      <Translatable of={{ kind: 'point', id: point.id }} text={point.statement}>{(words) => (
        <p className="text-foreground font-medium text-lg mb-3"><InlineVisibilityIcon visibility={point.visibility ?? 'public'} />{' '}{linkifyText(stripHashtags(words, point.tags))}</p>
      )}</Translatable>
    </>
  );
}
