/**
 * @file clarify-story-start.ts
 * @description P1632: what the story buttons share: the context that keeps today's page (chat cards), and where "Write it myself" goes.
 */
import { createContext } from 'react';
import type { ClarifyStartKind, ClarifyThreadStart } from '@/app/data/clarify-story-types';

/** True inside chat cards: their buttons open today's page, as before. */
export const TodaysStoryPage = createContext(false);

/** Today's page of a thread's start, from the ids the server returns with the thread. Null when the id it needs is not there: no link is drawn. */
export function writeMyselfHref(startKind: ClarifyStartKind, start: ClarifyThreadStart | null | undefined): string | null {
  if (startKind === 'story') return '/create';
  if (startKind === 'for_point') return start?.pointId ? `/create?pointId=${start.pointId}` : null;
  if (startKind === 'for_story') return start?.storyId ? `/story/${start.storyId}?addPoint=true` : null;
  return start?.docId ? `/create?docId=${start.docId}` : null;
}
