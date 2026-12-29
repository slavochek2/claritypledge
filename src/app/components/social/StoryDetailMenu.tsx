/**
 * @file StoryDetailMenu.tsx
 * @description P1763: the ⋯ menu on a story card: Share, and Report on other people's stories where reporting applies.
 */
import { useLanguage } from '@/i18n/use-language';
import { CardMenu } from '@/app/components/shared/card-footer-controls';
import { storyMenuProps } from '@/app/components/shared/card-menu-props';
import type { StoryWithAuthor } from '@/app/types';

export function StoryDetailMenu({ story, currentUserId, allowReport }: { story: StoryWithAuthor; currentUserId?: string; allowReport?: boolean }) {
  useLanguage();
  return (
    <CardMenu
      type="story"
      id={story.id}
      {...storyMenuProps(story, story.authorName, currentUserId)}
      report={allowReport ? { authorId: story.authorId, viewerId: currentUserId } : undefined}
    />
  );
}
