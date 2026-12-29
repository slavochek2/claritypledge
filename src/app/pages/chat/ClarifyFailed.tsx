/**
 * @file ClarifyFailed.tsx
 * @description P1631/P1632: the line a draft that failed or hit the daily limit shows in the Mirror thread. P1632 (founder, 2026-12-08: "it's a fallback ...
 * part of the failure message"): on the thread's latest card, "Write it myself" sits in this line beside Retry, not apart from it under the box.
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { isStory } from './clarify-story-lines';
import { CAPPED_TEXT, ERASED_TEXT, FAILED_TEXT, RETRY_LABEL, STORY_FAILED_TEXT } from './clarify-copy';
import { WriteMyselfLink } from './WriteMyself';

/** `self`: where "Write it myself" goes, given only to the thread's latest card; null draws no link. */
export function Failed({ draft, onRetry, self = null, startKind = '' }: { draft: ClarifyDraft; onRetry: () => void; self?: string | null; startKind?: string }) {
  useLanguage();
  return (
    <div role="alert" data-testid={`clarify-failed-${draft.id}`} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span>{draft.errorCode === 'erased' ? ERASED_TEXT : draft.state === 'capped' ? CAPPED_TEXT : isStory(draft) ? STORY_FAILED_TEXT : FAILED_TEXT}</span>
      {/* a capped draft cannot be retried: the cap is the answer */}
      {draft.state !== 'capped' && draft.errorCode !== 'erased' && (
        <Button type="button" variant="ghost" className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onRetry} data-testid="clarify-retry">{RETRY_LABEL}</Button>
      )}
      {self && <WriteMyselfLink href={self} startKind={startKind} />}
    </div>
  );
}
