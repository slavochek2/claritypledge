/**
 * @file StoryAsk.tsx
 * @description P1857 (D5): under a story in a call's chat, ask someone in the call to listen about it. Round 7, D90: only the
 * story's author is offered it (a story is told by its author), and it reads as the button above the tray does,
 * "Request to listen" with the hand, a short button on the right (RequestToListenUnder).
 */
import { useListeningGameContext } from './ListeningGameContext';
import { RequestToListenUnder } from './RequestToListenUnder';

export function StoryAsk({ storyId, authorId, viewerId }: { storyId: string; authorId: string; viewerId: string }) {
  const { canAsk = false, startFromStory } = useListeningGameContext() ?? {};
  if (!canAsk || !startFromStory || authorId !== viewerId) return null;
  return <RequestToListenUnder testId={`story-start-listening-${storyId}`} onPress={() => startFromStory(storyId)} />;
}
