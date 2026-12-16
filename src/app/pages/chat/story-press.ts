/**
 * @file story-press.ts
 * @description P1632: what a story button sends: the start, today's page (where the press goes when the Mirror is not used), and the place counted.
 */
import type { StoryStart } from '@/app/data/clarify-story-service';
import type { ClarifyPlace } from './clarify-analytics';

export interface StoryPress { start: StoryStart; today: string; place: ClarifyPlace }

/** "Share a Story": today's page is the empty story form. */
export const sharePress = (place: ClarifyPlace): StoryPress => ({ start: { kind: 'story' }, today: '/create', place });

/** "+ Add a story" on a point: today's page is the story form for that point. */
export const pointPress = (pointId: string, place: ClarifyPlace): StoryPress =>
  ({ start: { kind: 'for_point', pointId }, today: `/create?pointId=${pointId}`, place });

/** "+ Add a point" on the owner's story: today's page is the story page with its add-point form open. */
export const storyPress = (storyId: string, place: ClarifyPlace): StoryPress =>
  ({ start: { kind: 'for_story', storyId }, today: `/story/${storyId}?addPoint=true`, place });

/** "Share a story" from a doc: today's page is the story form for that doc. */
export const docPress = (docId: string): StoryPress =>
  ({ start: { kind: 'for_doc', docId }, today: `/create?docId=${docId}`, place: 'doc' });
