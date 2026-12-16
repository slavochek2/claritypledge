/**
 * @file clarify-story-author.ts
 * @description P1632 decision 8: the Mirror's draft story card shows its author as the product's story card does (photo, avatar colour, pledge
 * ring). The author is the signed-in owner, so the fields come from their profile.
 */
import type { StoryPointsAuthor } from '@/app/components/feed/story-points-author';
import type { Profile } from '@/app/types';

export function clarifyStoryAuthor(user: Profile | null | undefined, userId: string): StoryPointsAuthor {
  return {
    id: userId,
    name: user?.name ?? '',
    avatarUrl: user?.avatarUrl ?? undefined,
    avatarColor: user?.avatarColor,
    earsCount: 0,
    hasPledged: user?.hasPledged ?? false,
  };
}
