/**
 * @file StoryAsk.tsx
 * @description P1857 (D5): under a story in a call's chat, ask someone in the call to listen about it, as under a point.
 */
import { Hand } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { useListeningGameContext } from './ListeningGameContext';

export function StoryAsk({ storyId }: { storyId: string }) {
  const { canAsk = false, askName, startFromStory } = useListeningGameContext() ?? {};
  if (!canAsk || !startFromStory) return null;
  return (
    <Button type="button" variant="outline" size="sm" data-testid={`story-start-listening-${storyId}`} onClick={() => startFromStory(storyId)} className="mt-1.5 min-h-10 w-full gap-1.5 text-xs">
      <Hand className="h-3.5 w-3.5" aria-hidden="true" />
      {LISTENING_GAME_UI.askToListenAbout(askName)}
    </Button>
  );
}
