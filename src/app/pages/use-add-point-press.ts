/**
 * @file use-add-point-press.ts
 * @description P1632: "+ Add a point" on the story page. The press starts the Mirror; when the Mirror is not used, it opens the page's own
 * add-point form, which listens to `addPointTrigger` (each bump opens it).
 */
import { useCallback, useState } from 'react';
import { useStartStory } from '@/app/pages/chat/use-start-story';

export function useAddPointPress(): { addPointTrigger: number; addPoint: (storyId: string) => void } {
  const [addPointTrigger, setAddPointTrigger] = useState(0);
  const startStory = useStartStory();
  const addPoint = useCallback((storyId: string) => {
    startStory({ kind: 'for_story', storyId }, () => setAddPointTrigger((n) => n + 1), 'story_page');
  }, [startStory]);
  return { addPointTrigger, addPoint };
}
