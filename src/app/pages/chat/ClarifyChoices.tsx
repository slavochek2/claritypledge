/**
 * @file ClarifyChoices.tsx
 * @description P1632 decision 34: where a press that found several points draws its choices ("Which one do you mean?"), and the loading line that holds
 * their place until their read lands. Its own module so ClarifyDrafts stays within the size limits.
 */
import { Skeleton } from '@/components/ui/skeleton';
import type { ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import type { ClarifyTopicsControl } from './use-clarify-topics';
import { TopicList } from './ClarifyTopics';

export function DraftsLoading() {
  return (
    <div role="status" aria-label="Drafts" className="px-3 py-2" data-testid="clarify-drafts-loading">
      <Skeleton className="h-20 w-full rounded-lg" />
      <span className="sr-only">Loading drafts</span>
    </div>
  );
}

export interface ChoicesPlace {
  /** this place draws the choices, and the owner has not chosen yet */
  choosing?: boolean;
  chooseActive?: boolean;
  /** the first draft after the waiting one */
  chooseBefore?: string | null;
  name: string;
}

/**
 * The choices, or their loading line, at one spot of the place: before the draft `at` when that is the first draft after the waiting one, or (`at` null)
 * after the place's drafts when none of them is. Nothing anywhere else.
 */
export function Choices({ place, forced, at, drafts }: {
  place: ChoicesPlace; forced: { set: ClarifyTopicSet; control: ClarifyTopicsControl } | null; at: string | null; drafts: ReadonlyArray<{ id: string }>;
}) {
  if (!place.choosing || !place.chooseActive) return null;
  const here = at === null ? !drafts.some((d) => d.id === place.chooseBefore) : at === place.chooseBefore;
  if (!here) return null;
  return forced ? <TopicList set={forced.set} control={forced.control} name={place.name} forced /> : <DraftsLoading />;
}
