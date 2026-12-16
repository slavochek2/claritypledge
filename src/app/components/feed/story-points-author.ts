/**
 * @file story-points-author.ts
 * @description The story author shown with a story's linked points (`StoryLinkedPoints`). P1270 §4: these caption THE STORY AUTHOR'S stance on each
 * point, never anyone else's.
 */
import type { StoryWithAuthor } from '@/app/types';

export interface StoryPointsAuthor {
  id: string;
  name: string;
  avatarUrl?: string;
  avatarColor?: string;
  earsCount: number;
  hasPledged: boolean;
}

export function storyPointsAuthor(story: StoryWithAuthor): StoryPointsAuthor {
  return {
    id: story.authorId,
    name: story.authorName,
    avatarUrl: story.authorAvatarUrl ?? undefined,
    avatarColor: story.authorAvatarColor,
    earsCount: story.authorEarsCount ?? 0,
    hasPledged: story.authorHasPledged ?? false,
  };
}
