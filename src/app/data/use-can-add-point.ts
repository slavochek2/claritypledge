/**
 * @file use-can-add-point.ts
 * @description P1632: whether the author's "+ Add a point" shows on a story. A story bound to a chat card (P1631) can never have a
 * second point, so it shows no such button (the server refuses the start with `chat_bound`, and the link with a trigger). Only a
 * private story can be bound, so the server is asked only for the author's own private story; a public story, or anyone else's,
 * answers at once with no request. Until the answer arrives the button stays hidden, so it never flashes on a bound story.
 * A failed read counts as "not bound": the button shows, and the server still refuses a bound story.
 */
import { useEffect, useState } from 'react';
import { getMyChatBoundStoryIds } from './chat-point-stories-service';

type StoryRef = { id: string; visibility?: string | null } | null | undefined;

/** One read shared by every card asking at the same moment (the story page and its card); nothing is kept after it settles. */
let inflight: Promise<Set<string>> | null = null;
function boundIds(): Promise<Set<string>> {
  inflight ??= getMyChatBoundStoryIds().catch(() => new Set<string>()).finally(() => {
    inflight = null;
  });
  return inflight;
}

export function useCanAddPoint(story: StoryRef, isAuthor: boolean): boolean {
  const id = story?.id;
  const ask = !!id && isAuthor && story?.visibility === 'private';
  const [answer, setAnswer] = useState<{ id: string; bound: boolean } | null>(null);
  useEffect(() => {
    if (!ask || !id) return;
    let live = true;
    void boundIds().then((ids) => {
      if (live) setAnswer({ id, bound: ids.has(id) });
    });
    return () => {
      live = false;
    };
  }, [ask, id]);
  if (!id || !isAuthor) return false;
  if (!ask) return true;
  return answer?.id === id && !answer.bound;
}
