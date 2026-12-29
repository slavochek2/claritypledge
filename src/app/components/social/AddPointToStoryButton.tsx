/**
 * @file AddPointToStoryButton.tsx
 * @description The author's "+ Add a point" on a story card (StoryCardDetail, StoryCardWithLinks). Shown only to the story's author,
 * and never on a story bound to a chat card (P1632: such a story can never have a second point; see useCanAddPoint).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { StartStoryButton } from '@/app/pages/chat/StartStoryControls';
import { storyPress } from '@/app/pages/chat/story-press';
import { useCanAddPoint } from '@/app/data/use-can-add-point';

export function AddPointToStoryButton({ story, isAuthor, onAddPoint }: {
  story: { id: string; visibility?: string | null };
  isAuthor: boolean;
  /** The story page opens its own inline form instead of the Mirror. */
  onAddPoint?: () => void;
}) {
  useLanguage();
  if (!useCanAddPoint(story, isAuthor)) return null;
  return (
    <StartStoryButton
      press={storyPress(story.id, 'story_card')} onPress={onAddPoint}
      className="px-2 py-1 text-xs font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors whitespace-nowrap"
      aria-label={t`Add a point to this story`}
      data-add-point=""
    >
      <Trans>+ Add a point</Trans>
    </StartStoryButton>
  );
}
