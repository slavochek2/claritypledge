/**
 * @file ClarifyStoryFooter.tsx
 * @description P1632: the footer of the Mirror's draft story card, built from the list story card's own parts: the same footer row
 * (`story-card-footer`), the same `1 point` expander, and the same expansion (`StoryLinkedPoints`). The draft's own actions are not here: they
 * belong to the story and sit in its header, so opening the point never moves them (founder, from a screenshot).
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { toast } from 'sonner';
import { CardExpander, CardFooterActions } from '@/app/components/shared/card-footer-controls';
import { StoryLinkedPoints } from '@/app/components/feed/story-linked-points';
import type { StoryPointsAuthor } from '@/app/components/feed/story-points-author';
import { loadAttachment } from '@/app/data/chat-ui-helpers';
import type { PointSummary } from '@/app/types';
import { LOAD_FAILED_TEXT } from './clarify-copy';

export function ClarifyStoryFooter({ pointId, userId, author }: { pointId: string; userId: string; author: StoryPointsAuthor }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState<PointSummary | null>(null);
  const toggle = () => {
    setOpen(!open);
    if (open || point) return;
    loadAttachment('point', pointId, userId).then((item) => {
      const p = item?.kind === 'point' ? item.point : undefined; // no item (deleted or unreadable) is the same failure
      if (!p) throw new Error('no point');
      setPoint({ id: p.id, statement: p.statement, tags: p.tags ?? [], systemTags: p.systemTags ?? [], visibility: p.visibility });
    }).catch(() => { setOpen(false); toast.error(LOAD_FAILED_TEXT); });
  };
  return (
    <div className="flex flex-col gap-2 border-t border-border px-4 py-2.5" data-testid="story-card-footer">
      <CardFooterActions type="story">
        <CardExpander label={t`1 point`} expanded={open} onToggle={toggle} testId="feed-story-point-expander" />
      </CardFooterActions>
      {/* no viewer passed: the draft's point is shown, not voted on, here */}
      {open && point && <StoryLinkedPoints points={[point]} author={author} />}
    </div>
  );
}
